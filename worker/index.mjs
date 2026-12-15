import {recordVisit,report} from './stats.mjs';
import { appReady, editorAPI, EditorError } from './editor.mjs';

import {publicMedia,authorMedia} from './media.mjs';

const BLOG = 'https://liulujia.com';
const oldBlog='https://liu-lujia.github.io';
const oldAPI='https://blog-api.liulujia.workers.dev';
const authorManifest={
  id:'/v2/author',name:'Lujia 管理',short_name:'Lujia 管理',lang:'zh-CN',
  start_url:'/v2/author',scope:'/v2/',display:'standalone',
  theme_color:'#f5f5f5',background_color:'#ffffff',
  icons:[
    {src:'/v2/icons/lujia-192.png',sizes:'192x192',type:'image/png',purpose:'any'},
    {src:'/v2/icons/lujia-512.png',sizes:'512x512',type:'image/png',purpose:'any'},
    {src:'/v2/icons/lujia-maskable-512.png',sizes:'512x512',type:'image/png',purpose:'maskable'}
  ]
};
const OWNER = 'Liu-LuJia';
const OWNER_ID = 191879330;
const SESSION = '__Host-blog-session';
const FLOW = '__Host-blog-flow';
const lifetime = 30 * 86400;
const idleLifetime = 7 * 86400;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const safeToken = /^[A-Za-z0-9_-]{43}$/;

function encode(bytes) {
  return btoa(String.fromCharCode(...new Uint8Array(bytes))).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'');
}
const random = () => encode(crypto.getRandomValues(new Uint8Array(32)));
const digest = async value => encode(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value)));
const cookie = (name,value,seconds) => name+'='+value+'; Path=/; Max-Age='+seconds+'; HttpOnly; Secure; SameSite=Lax';
function readCookie(request,name) {
  const prefix = name+'=';
  return (request.headers.get('Cookie') || '').split(';').map(s=>s.trim()).find(s=>s.startsWith(prefix))?.slice(prefix.length);
}
function reply(body,status=200,headers={}) {
  return new Response(body,{status,headers:{
    'Cache-Control':'no-store','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff',
    'X-Frame-Options':'DENY','X-Robots-Tag':'noindex, nofollow',
    'Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'self' https://liulujia.com",
    ...headers
  }});
}
const json = (data,status=200,headers={}) => reply(JSON.stringify(data),status,{'Content-Type':'application/json',...headers});
const redirect = location => reply(null,303,{Location:location});
function page(title,content,status=200) {
  return reply('<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>'+title+'</title><style>:root{color-scheme:light dark}body{font:16px/1.6 system-ui;max-width:42rem;margin:8vh auto;padding:0 1rem}main{border:1px solid GrayText;border-radius:6px;padding:1rem}h1{font-size:1.25rem;margin:0}button,a{font:inherit;color:inherit}form{margin:1rem 0}</style><main><h1>'+title+'</h1>'+content+'<a href="'+BLOG+'/admin/">返回博客</a></main></html>',status,{'Content-Type':'text/html;charset=utf-8'});
}
async function ownerSession(request,db,now,renew) {
  const sid = readCookie(request,SESSION);
  if (!sid) return null;
  // The hash binds both the absolute deadline and the random secret to the D1 row.
  const current=/^(\d{10})\.([A-Za-z0-9_-]{43})$/.exec(sid);
  if(current){
    const deadline=Number(current[1]);
    if(deadline<=now)return null;
    if(renew) return db.prepare('UPDATE author_session SET expires=MAX(expires,?) WHERE cookie_hash=? AND owner_id=? AND expires>? RETURNING cookie_hash, expires')
      .bind(Math.min(deadline,now+idleLifetime),await digest(sid),OWNER_ID,now).first();
  } else if (!safeToken.test(sid)) return null;
  return db.prepare('SELECT cookie_hash, expires FROM author_session WHERE cookie_hash=? AND owner_id=? AND expires>?')
    .bind(await digest(sid),OWNER_ID,now).first();
}

// Only these public rows may be reused. Never cache the authenticated response.
const publicLists=new WeakMap();
async function publishedRows(env,blog,upstream){
  const cached=publicLists.get(env);
  if(cached?.until>Date.now())return cached.rows;
  const controller=new AbortController();
  const timeout=setTimeout(()=>controller.abort(),450);
  try{
    const response=await upstream(blog+'/post-list.json',{redirect:'manual',signal:controller.signal});
    if(!response.ok)return '';
    const posts=await response.json();
    if(!Array.isArray(posts) || posts.length>=1000)return '';
    let rows='';
    for(const {slug,title,date,count} of posts){
      if(typeof slug!=='string' || slug.length>90 || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) ||
         typeof title!=='string' || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isSafeInteger(count) || count<0)return '';
      const label=title.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
      rows+='<li><button class="open-item" data-public-post="'+slug+'">'+label+
        '<small>'+date+' · '+count.toLocaleString('zh-CN')+' 字</small></button></li>';
    }
    publicLists.set(env,{rows,until:Date.now()+60000});
    return rows;
  }catch{return '';}finally{clearTimeout(timeout);}
}

export async function route(request,env,upstream=(url, init) => globalThis.fetch(url, init),assets={}) {
  const url = new URL(request.url);
  // Explicitly trusted transition hosts. Each private request must remain same-origin.
  const API=url.origin;
  const BLOG=env.BLOG_URL?.replace(/\/$/,'');
  const CALLBACK=API+'/auth/callback';
  const path = url.pathname;
  const origin = request.headers.get('Origin');
  const now = Math.floor(Date.now()/1000);
  const db = env.AUTH_DB;
  if (![oldAPI,'https://api.liulujia.com'].includes(API) || ![oldBlog,'https://liulujia.com'].includes(BLOG) || env.GITHUB_OWNER?.toLowerCase() !== OWNER.toLowerCase() ||
      !db || !env.GITHUB_CLIENT_ID || !env.GITHUB_CLIENT_SECRET) return json({error:'configuration'},503);

  if(request.method==='GET' && path==='/v2/manifest.webmanifest'){
    return reply(JSON.stringify(authorManifest),200,{'Content-Type':'application/manifest+json'});
  }
  if(request.method==='GET' && assets.icons && Object.hasOwn(assets.icons,path)){
    return reply(Uint8Array.from(atob(assets.icons[path]),c=>c.charCodeAt(0)),200,{'Content-Type':'image/png'});
  }
  if(path.startsWith('/media/') && request.method==='GET'){
    try{return await publicMedia(path.slice(7),env,upstream);}
    catch(err){return json({error:err instanceof EditorError?err.message:'media_index'},err instanceof EditorError?err.status:503);}
  }
  if(path==='/v2/visit'){
    const revision={'X-Blog-Stats':'visit-delivery-1'};
    if(request.method!=='POST'||origin!==BLOG)return reply(null,403,revision);
    const check=url.searchParams.get('check')==='1';
    const headers={...revision,'Access-Control-Allow-Origin':BLOG,Vary:'Origin',
      'Access-Control-Expose-Headers':'X-Blog-Stats, X-Blog-Visit, X-Blog-Reason'};
    try{
      const result=readCookie(request,SESSION)?'author':await recordVisit({request,env,now,upstream,shortBody,uuid,digest,check});
      const counted=['page','article','pending'].includes(result);
      headers['X-Blog-Visit']=counted?result:'ignored';
      if(check){
        if(!counted)headers['X-Blog-Reason']=result;
        console.info({event:'stats_visit_check',result});
      }
      return reply(null,204,headers);
    }catch{
      console.warn({event:'stats_write_failed'});
      headers['X-Blog-Visit']='failed';
      return reply(null,503,headers);
    }
  }
  // Display-only status accepts no credentials.
  if (path === '/v2/display' && request.method === 'POST') {
    if (origin !== BLOG) return json({error:'origin'},403);
    const id = await shortBody(request);
    const row = uuid.test(id) && await db.prepare('SELECT expires FROM author_session WHERE display_id=? AND owner_id=? AND expires>?')
      .bind(id,OWNER_ID,now).first();
    return json({active:!!row,expiresAt:row ? row.expires*1000 : null},200,{'Access-Control-Allow-Origin':BLOG,Vary:'Origin'});
  }
  if (path === '/v2/login' && request.method === 'POST') {
    if (origin !== BLOG) return json({error:'origin'},403);
    const display = new URLSearchParams(await shortBody(request)).get('display');
    if (!display || !uuid.test(display)) return json({error:'invalid_request'},400);
    const state = random(), browser = random(), verifier = random();
    await db.batch([
      db.prepare('DELETE FROM oauth_attempt WHERE expires<=?').bind(now),
      db.prepare('DELETE FROM author_session WHERE expires<=?').bind(now),
      db.prepare('INSERT INTO oauth_attempt VALUES(?,?,?,?,?)').bind(await digest(state),await digest(browser),verifier,display,now+600)
    ]);
    const authorize = new URL('https://github.com/login/oauth/authorize');
    authorize.search = new URLSearchParams({client_id:env.GITHUB_CLIENT_ID,redirect_uri:CALLBACK,
      scope:'read:user',state,code_challenge:await digest(verifier),code_challenge_method:'S256'}).toString();
    const response = redirect(authorize.href);
    response.headers.append('Set-Cookie',cookie(FLOW,browser,600));
    return response;
  }
  if (path === '/auth/callback' && request.method === 'GET') {
    return callback(request, env, upstream, now, BLOG, CALLBACK);
  }
  const editor = path.startsWith('/v2/editor/');
  if (!editor && !['/v2/stats','/v2/stats.js','/v2/author','/v2/session','/v2/logout','/v2/author.js','/v2/author.css','/v2/preview-worker.js'].includes(path)) return json({error:'not_found'},404);
  if (!editor && request.method !== (path === '/v2/logout' ? 'POST' : 'GET')) return json({error:'method'},405);
  if ((origin && origin !== API) || (request.method !== 'GET' && origin !== API)) return json({error:'origin'},403);
  const renew = path==='/v2/author' || path==='/v2/stats' || (editor && !path.startsWith('/v2/editor/deployment/'));
  const session = await ownerSession(request,db,now,renew);
  if (!session) return (path === '/v2/author'||path==='/v2/stats') ? page('作者会话已结束','<p>请从博客作者页重新登录。</p>',401) : json({error:'unauthorized'},401);
  if (path === '/v2/session') return json({githubUserId:OWNER_ID,login:OWNER,expiresAt:new Date(session.expires*1000).toISOString()});
  if (editor) {
    try {
      const csrf = await digest('author-editor-v2.2:' + readCookie(request,SESSION));
      const resource=path.slice('/v2/editor/'.length);
      const context={path:resource,request,env,upstream,csrf,owner:OWNER_ID};
      if(resource==='stats' && request.method==='GET')return await report({env,upstream,now,url,json,digest});
      if(resource==='media' || resource.startsWith('media/')){
        if(request.method!=='GET' && request.headers.get('X-Blog-CSRF')!==csrf)throw new EditorError(403,'csrf');
        const result=await authorMedia(context);
        return result instanceof Response?result:json(result);
      }
      const result = await editorAPI(context);
      return json(result);
    } catch (err) {
      const id=crypto.randomUUID(), known=err instanceof EditorError;
      const reason=known ? err.message : 'editor_unavailable', status=known ? err.status : 503;
      console.warn({event:'author_editor',id,reason,status});
      return json({error:reason,id},status);
    }
  }
  if (path === '/v2/logout') {
    await db.prepare('DELETE FROM author_session WHERE cookie_hash=?').bind(session.cookie_hash).run();
    const response = redirect(BLOG+'/admin/');
    response.headers.append('Set-Cookie',cookie(SESSION,'',0));
    return response;
  }
  if(path==='/v2/stats.js')return reply(assets.statsJs,200,{'Content-Type':'text/javascript;charset=utf-8'});
  if (path==='/v2/author.js') return reply(assets.js,200,{'Content-Type':'text/javascript;charset=utf-8'});
  if (path==='/v2/preview-worker.js') return reply(assets.preview,200,{'Content-Type':'text/javascript;charset=utf-8'});
  if (path==='/v2/author.css') return reply(assets.css,200,{'Content-Type':'text/css;charset=utf-8'});
  // An advisory flag only. Reads and writes still authenticate independently.
  let markup=path==='/v2/stats'?assets.statsHtml:
    assets.html?.replace('<body>',appReady(env)?'<body data-repository>':'<body>');
  if(path==='/v2/author' && appReady(env) && !url.searchParams.get('post') && markup){
    const rows=await publishedRows(env,BLOG,upstream);
    if(rows)markup=markup.replace('<ul id="posts"></ul>',()=>'<ul id="posts" aria-busy="true">'+rows+'</ul>');
  }
  return reply(markup?.replaceAll('https://liulujia.com/',BLOG+'/'),200,{'Content-Type':'text/html;charset=utf-8',
    'Content-Security-Policy':"default-src 'none'; manifest-src 'self'; script-src 'self'; worker-src 'self'; style-src 'self'; img-src https:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'"});
}
// Log only labels chosen by this module, a fresh diagnostic ID and numeric HTTP status.
// Never pass an exception, URL, request/response, DB row or OAuth value to the logger.
class CallbackFailure extends Error {
  constructor(reason, status = 503, upstreamStatus) {
    super('Callback failed');
    this.reason = reason;
    this.status = status;
    this.upstreamStatus = upstreamStatus;
  }
}

async function githubJson(upstream, url, init) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10000);
  let response;
  try {
    response = await upstream(url, { ...init, redirect: 'manual', signal: controller.signal });
    if (response.status >= 300 && response.status < 400) {
      throw new CallbackFailure('redirect_refused', 503, response.status);
    }
    if (!response.ok) throw new CallbackFailure('upstream_http', 503, response.status);
    return await response.json();
  } catch (error) {
    if (error instanceof CallbackFailure) throw error;
    if (controller.signal.aborted) throw new CallbackFailure('timeout');
    throw new CallbackFailure(response ? 'invalid_response' : 'fetch_failed');
  } finally {
    clearTimeout(timeout);
  }
}

async function callback(request, env, upstream, now, BLOG, CALLBACK) {
  const id = crypto.randomUUID();
  let stage = 'validate';
  function enter(next) {
    stage = next;
    console.info({ event: 'oauth_callback', id, stage, result: 'started' });
  }
  try {
    enter('validate');
    const params = new URL(request.url).searchParams;
    const state = params.get('state'), browser = readCookie(request,FLOW);
    if (!safeToken.test(state || '') || !safeToken.test(browser || '')) {
      throw new CallbackFailure('invalid_flow',400);
    }
    enter('consume_attempt');
    // A single mutation consumes the browser-bound attempt even for simultaneous callbacks.
    const attempt = await env.AUTH_DB.prepare('DELETE FROM oauth_attempt WHERE state_hash=? AND browser_hash=? AND expires>? RETURNING verifier, display_id')
      .bind(await digest(state),await digest(browser),now).first();
    if (!attempt) throw new CallbackFailure('expired_or_used',400);
    const code = params.get('code');
    if (!code || code.length > 512) throw new CallbackFailure('authorization_incomplete',400);

    enter('token_exchange');
    const token = await githubJson(upstream,'https://github.com/login/oauth/access_token',{
      method:'POST', headers:{Accept:'application/json','Content-Type':'application/x-www-form-urlencoded','User-Agent':'Lujia-blog-auth'},
      body:new URLSearchParams({client_id:env.GITHUB_CLIENT_ID,client_secret:env.GITHUB_CLIENT_SECRET,
        redirect_uri:CALLBACK,code,code_verifier:attempt.verifier})
    });
    if (typeof token?.access_token !== 'string' || !token.access_token) throw new CallbackFailure('exchange_refused',403);
    if (token.scope !== 'read:user') throw new CallbackFailure('scope_mismatch',403);

    enter('identity_lookup');
    const user = await githubJson(upstream,'https://api.github.com/user',{headers:{
      Authorization:'Bearer '+token.access_token, Accept:'application/vnd.github+json','User-Agent':'Lujia-blog-auth'
    }});
    enter('owner_check');
    if (user?.id !== OWNER_ID || typeof user.login !== 'string' || user.login.toLowerCase() !== OWNER.toLowerCase()) {
      throw new CallbackFailure('owner_denied',403);
    }

    enter('write_session');
    const sid = (now+lifetime)+'.'+random(), old = readCookie(request,SESSION);
    const db = env.AUTH_DB;
    await db.batch([
      db.prepare('DELETE FROM author_session WHERE cookie_hash=? OR display_id=?').bind(await digest(old || ''),attempt.display_id),
      db.prepare('INSERT INTO author_session(cookie_hash,owner_id,display_id,expires) VALUES(?,?,?,?)').bind(await digest(sid),OWNER_ID,attempt.display_id,now+idleLifetime)
    ]);
    enter('return_blog');
    const response = redirect(BLOG+'/admin/');
    response.headers.append('Set-Cookie',cookie(SESSION,sid,lifetime));
    response.headers.append('Set-Cookie',cookie(FLOW,'',0));
    console.info({event:'oauth_callback',id,stage,result:'ok'});
    return response;
  } catch (error) {
    const known = error instanceof CallbackFailure;
    const reason = known ? error.reason : 'operation_failed';
    const status = known ? error.status : 503;
    console.warn({event:'oauth_callback',id,stage,result:'failed',reason,status,
      ...(known && error.upstreamStatus ? {upstreamStatus:error.upstreamStatus} : {})});
    const title = status === 400 ? '登录请求已失效' : status === 403 ? '作者授权未通过' : '认证服务暂时不可用';
    const response = page(title,'<p>请从博客作者页重新登录。</p><p>诊断编号：'+id+'</p>',status);
    response.headers.set('X-Auth-Diagnostic',id);
    return response;
  }
}

async function shortBody(request) {
  const reader = request.body?.getReader();
  if (!reader) return '';
  let size=0, text='';
  const decoder=new TextDecoder();
  for (;;) {
    const {done,value}=await reader.read();
    if (done) return text+decoder.decode();
    size+=value.length;
    if (size>256) { await reader.cancel(); return ''; }
    text+=decoder.decode(value,{stream:true});
  }
}
export function createWorker(assets) {return {async fetch(request,env) {
  try {return await route(request,env,undefined,assets);}
  catch {return page('认证服务暂时不可用','<p>请稍后从博客作者页重试。</p>',503);}
}};}

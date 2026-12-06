const BLOG = 'https://liu-lujia.github.io';
const API = 'https://blog-api.liulujia.workers.dev';
const CALLBACK = API + '/auth/callback';
const OWNER = 'Liu-LuJia';
const OWNER_ID = 191879330;
const SESSION = '__Host-blog-session';
const FLOW = '__Host-blog-flow';
const lifetime = 3600;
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
    'Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'self' https://liu-lujia.github.io",
    ...headers
  }});
}
const json = (data,status=200,headers={}) => reply(JSON.stringify(data),status,{'Content-Type':'application/json',...headers});
const redirect = location => reply(null,303,{Location:location});
function page(title,content,status=200) {
  return reply('<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>'+title+'</title><style>:root{color-scheme:light dark}body{font:16px/1.6 system-ui;max-width:42rem;margin:8vh auto;padding:0 1rem}main{border:1px solid GrayText;border-radius:6px;padding:1rem}h1{font-size:1.25rem;margin:0}button,a{font:inherit;color:inherit}form{margin:1rem 0}</style><main><h1>'+title+'</h1>'+content+'<a href="'+BLOG+'/admin/">返回博客</a></main></html>',status,{'Content-Type':'text/html;charset=utf-8'});
}
async function ownerSession(request,db,now) {
  const sid = readCookie(request,SESSION);
  if (!sid || !safeToken.test(sid)) return null;
  return db.prepare('SELECT cookie_hash, expires FROM author_session WHERE cookie_hash=? AND owner_id=? AND expires>?')
    .bind(await digest(sid),OWNER_ID,now).first();
}

export async function route(request,env,upstream=fetch) {
  const url = new URL(request.url);
  const path = url.pathname;
  const origin = request.headers.get('Origin');
  const now = Math.floor(Date.now()/1000);
  const db = env.AUTH_DB;
  if (url.origin !== API || env.BLOG_URL?.replace(/\/$/,'') !== BLOG || env.GITHUB_OWNER?.toLowerCase() !== OWNER.toLowerCase() ||
      !db || !env.GITHUB_CLIENT_ID || !env.GITHUB_CLIENT_SECRET) return json({error:'configuration'},503);

  // Only this display-only endpoint allows a cross-origin response. It accepts no credentials.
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
    const state = url.searchParams.get('state'), browser = readCookie(request,FLOW);
    if (!safeToken.test(state || '') || !safeToken.test(browser || '')) return page('登录请求无效','<p>请返回博客重新登录。</p>',400);
    const attempt = await db.prepare('DELETE FROM oauth_attempt WHERE state_hash=? AND browser_hash=? AND expires>? RETURNING verifier, display_id')
      .bind(await digest(state),await digest(browser),now).first();
    if (!attempt) return page('登录请求已失效','<p>请返回博客重新登录。</p>',400);
    const code = url.searchParams.get('code');
    if (!code || code.length>512) return page('授权未完成','',400);
    const options = {redirect:'error',signal:AbortSignal.timeout(10000)};
    const exchange = await upstream('https://github.com/login/oauth/access_token',{...options,method:'POST',
      headers:{Accept:'application/json'},body:new URLSearchParams({client_id:env.GITHUB_CLIENT_ID,client_secret:env.GITHUB_CLIENT_SECRET,
        redirect_uri:CALLBACK,code,code_verifier:attempt.verifier})});
    const token = exchange.ok && await exchange.json();
    if (!token?.access_token || token.scope !== 'read:user') return page('GitHub 授权失败','<p>请检查 OAuth 应用授权范围后重试。</p>',403);
    const identity = await upstream('https://api.github.com/user',{...options,headers:{Authorization:'Bearer '+token.access_token,
      Accept:'application/vnd.github+json','User-Agent':'Lujia-blog-auth'}});
    const user = identity.ok && await identity.json();
    if (user?.id !== OWNER_ID || user.login?.toLowerCase() !== OWNER.toLowerCase()) return page('此账号没有作者权限','',403);
    const sid = random(), old = readCookie(request,SESSION);
    await db.batch([
      db.prepare('DELETE FROM author_session WHERE cookie_hash=? OR display_id=?').bind(await digest(old || ''),attempt.display_id),
      db.prepare('INSERT INTO author_session VALUES(?,?,?,?)').bind(await digest(sid),OWNER_ID,attempt.display_id,now+lifetime)
    ]);
    const response = redirect(BLOG+'/admin/');
    response.headers.append('Set-Cookie',cookie(SESSION,sid,lifetime));
    response.headers.append('Set-Cookie',cookie(FLOW,'',0));
    return response;
  }
  if (!['/v2/author','/v2/session','/v2/editor/capabilities','/v2/logout'].includes(path)) return json({error:'not_found'},404);
  if (request.method !== (path === '/v2/logout' ? 'POST' : 'GET')) return json({error:'method'},405);
  if ((origin && origin !== API) || (path === '/v2/logout' && origin !== API)) return json({error:'origin'},403);
  const session = await ownerSession(request,db,now);
  if (!session) return path === '/v2/author' ? page('作者会话已结束','<p>请从博客作者页重新登录。</p>',401) : json({error:'unauthorized'},401);
  if (path === '/v2/session') return json({githubUserId:OWNER_ID,login:OWNER,expiresAt:new Date(session.expires*1000).toISOString()});
  if (path === '/v2/editor/capabilities') return json({canEdit:false,canPublish:false});
  if (path === '/v2/logout') {
    await db.prepare('DELETE FROM author_session WHERE cookie_hash=?').bind(session.cookie_hash).run();
    const response = redirect(BLOG+'/admin/');
    response.headers.append('Set-Cookie',cookie(SESSION,'',0));
    return response;
  }
  return page('作者管理','<p>已登录 · Liu-LuJia</p><p>Markdown 编辑器尚未开放。</p><form method="post" action="/v2/logout"><button>退出登录</button></form>');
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
export default {async fetch(request,env) {
  try {return await route(request,env);}
  catch {return page('认证服务暂时不可用','<p>请稍后从博客作者页重试。</p>',503);}
}};

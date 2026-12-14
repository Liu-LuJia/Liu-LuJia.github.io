import {applyBatch} from './batch.mjs';
import { parseDocument, stringify } from 'yaml';
import { articleBytes as LIMIT } from './editor-limits.mjs';
import { pages, wordCount } from './editor-pages.mjs';

const REPO = 'Liu-LuJia.github.io';
const ROOT = 'https://api.github.com/repos/Liu-LuJia/' + REPO + '/contents/src/content/blog';
const PAGE_ROOT = 'https://api.github.com/repos/Liu-LuJia/' + REPO + '/contents/src/site-content/';
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const SHA = /^[0-9a-f]{40}$/;
const utf8 = new TextEncoder();
const pageSize=8;
const installationTokens=new WeakMap(); // Server memory, bounded by GitHub expiry and the current bindings.
const summaries=new Map(); // Immutable Git blob SHA -> metadata only.
export class EditorError extends Error {
  constructor(status, reason) { super(reason); this.status = status; }
}
function fail(status, reason) { throw new EditorError(status, reason); }
function checkSlug(id) {
  if (typeof id !== 'string' || id.length > 90 || !SLUG.test(id)) fail(400, 'invalid_slug');
}
function bytes64(bytes) {
  let str = '';
  for (let i=0; i<bytes.length; i+=8192) str += String.fromCharCode(...bytes.subarray(i,i+8192));
  return btoa(str);
}
const web64 = bytes => bytes64(bytes).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'');
// GitHub downloads PKCS#1 PEM. WebCrypto imports the same DER key inside PKCS#8.
function der(tag,bytes) {
  const length=[];
  for(let n=bytes.length;n>0;n=Math.floor(n/256)) length.unshift(n%256);
  const header=bytes.length<128?[tag,bytes.length]:[tag,128+length.length,...length];
  return Uint8Array.from([...header,...bytes]);
}
function signingKey(pem) {
  const match=/^-----BEGIN (RSA PRIVATE KEY|PRIVATE KEY)-----\s*([A-Za-z0-9+/=\s]+?)\s*-----END \1-----$/.exec(pem.trim());
  if(!match) throw new Error('key format');
  const bytes=Uint8Array.from(atob(match[2].replace(/\s/g,'')),c=>c.charCodeAt(0));
  if(match[1]==='PRIVATE KEY') return bytes;
  const versionAndRsaAlgorithm=[2,1,0,48,13,6,9,42,134,72,134,247,13,1,1,1,5,0];
  return der(48,[...versionAndRsaAlgorithm,...der(4,bytes)]);
}
export const appReady = env => !!(env.GH_APP_ID && env.GH_INSTALLATION_ID && env.GH_PRIVATE_KEY);
async function github(env, fetcher) {
  if (!appReady(env)) fail(503,'app_not_configured');
  if (!/^\d+$/.test(env.GH_APP_ID) || !/^\d+$/.test(env.GH_INSTALLATION_ID)) fail(503,'app_configuration');
  async function send(url,token,method,body,accept='application/vnd.github+json') {
    try {
      return await fetcher(url,{method,redirect:'manual',signal:AbortSignal.timeout(12000),
        headers:{'User-Agent':'Lujia-author','X-GitHub-Api-Version':'2022-11-28',Accept:accept,
          Authorization:'Bearer '+token,'Content-Type':'application/json'},body:body && JSON.stringify(body)});
    } catch { fail(503,'github_unavailable'); }
  }
  async function installationToken(){
    const cached=installationTokens.get(env);
    if(cached && cached.until>Date.now())return cached.token;
    const now = Math.floor(Date.now()/1000);
    const claims = [ {alg:'RS256',typ:'JWT'}, {iat:now-60,exp:now+480,iss:String(env.GH_APP_ID)} ];
    const input = claims.map(c=>web64(utf8.encode(JSON.stringify(c)))).join('.');
    let signature;
    try {
      const key = signingKey(env.GH_PRIVATE_KEY);
      const signer = await crypto.subtle.importKey('pkcs8',key,{name:'RSASSA-PKCS1-v1_5',hash:'SHA-256'},false,['sign']);
      signature = await crypto.subtle.sign('RSASSA-PKCS1-v1_5',signer,utf8.encode(input));
    } catch { fail(503,'app_key'); }
    const res = await send('https://api.github.com/app/installations/'+env.GH_INSTALLATION_ID+'/access_tokens',
      input+'.'+web64(new Uint8Array(signature)),'POST',{repositories:[REPO],permissions:{contents:'write'}});
    if (!res.ok) fail(503,'app_installation');
    const {token,expires_at} = await res.json();
    if (typeof token !== 'string' || !token) fail(503,'app_installation');
    const until=Math.min(Date.now()+300000, Date.parse(expires_at)-60000);
    if(until>Date.now())installationTokens.set(env,{token,until});
    return token;
  }
  const token=await installationToken();
  async function contents(id,method='GET',body,ref='main'){
    if (id !== null && !pages.has(id)) checkSlug(id);
    const resource=pages.has(id) ? PAGE_ROOT+pages.get(id).file : ROOT+(id===null?'':'/'+id+'.md');
    const path=resource+(method==='GET'?'?ref='+ref:'');
    const result = await send(path,token,method,body,method==='GET' && id!==null?'application/vnd.github.object+json':undefined);
    if (result.status === 401 && installationTokens.get(env)?.token===token)installationTokens.delete(env);
    if (result.status === 404 && id !== null && method === 'GET') return null;
    if ([409,422].includes(result.status) || (method === 'DELETE' && result.status === 404)) fail(409,'repository_conflict');
    if (!result.ok) fail(503,'repository_unavailable');
    const data=await result.json();
    if (method==='GET' && data.type==='file') {
      if (data.size>LIMIT) fail(413,'too_large');
      if (data.encoding==='none' && SHA.test(data.sha)) {
        // GitHub omits inline content above 1 MiB. Read the immutable blob we just inspected.
        const blob=await send('https://api.github.com/repos/Liu-LuJia/'+REPO+'/git/blobs/'+data.sha,token,'GET');
        if (!blob.ok) fail(503,'repository_unavailable');
        const body=await blob.json();
        if (body.sha!==data.sha || body.size!==data.size || body.encoding!=='base64') fail(503,'repository_unavailable');
        Object.assign(data,{encoding:body.encoding,content:body.content});
      }
    }
    return data;
  }
  const git='https://api.github.com/repos/Liu-LuJia/'+REPO+'/git/';
  async function request(path,method='GET',body){
    const response=await send(git+path,token,method,body);
    if([409,422].includes(response.status))fail(409,'repository_conflict');
    if(!response.ok)fail(503,'repository_unavailable');
    return response.json();
  }
  contents.git=request;
  contents.modified=async id=>{
    checkSlug(id);
    const url='https://api.github.com/repos/Liu-LuJia/'+REPO+'/commits?path=src/content/blog/'+id+'.md&sha=main&per_page=1';
    const res=await send(url,token,'GET');
    if(!res.ok)fail(503,'repository_unavailable');
    const date=(await res.json())[0]?.commit?.committer?.date;
    if(!Number.isFinite(Date.parse(date)))fail(503,'repository_unavailable');
    return Date.parse(date);
  };
  contents.rename=async (id,target,base,draft)=>{
    checkSlug(id);
    checkSlug(target);
    const head=await request('ref/heads/main');
    const parent=head.object?.sha;
    if(!SHA.test(parent ?? ''))fail(503,'repository_unavailable');
    const [previous,existing]=await Promise.all([contents(id,'GET',undefined,parent),contents(target,'GET',undefined,parent)]);
    if(!previous && existing){
      const original=await request('blobs/'+base);
      if(original.sha!==base || original.size>LIMIT)fail(409,'repository_conflict');
      const expected=toSource(draft,{...original,type:'file'});
      if(existing.content?.replace(/\s/g,'')===bytes64(utf8.encode(expected)))return {baseSha:existing.sha};
    }
    if(previous?.sha!==base)fail(409,'repository_conflict');
    if(existing)fail(409,'slug_taken');
    const content=toSource(draft,previous);
    if(utf8.encode(content).length>LIMIT)fail(413,'too_large');
    const commit=await request('commits/'+parent);
    const oldPath='src/content/blog/'+id+'.md',newPath='src/content/blog/'+target+'.md';
    const {sha:baseSha}=await request('blobs','POST',{content,encoding:'utf-8'});
    if(!SHA.test(baseSha ?? ''))fail(503,'repository_unavailable');
    const tree=await request('trees','POST',{base_tree:commit.tree.sha,tree:[
      {path:oldPath,mode:'100644',type:'blob',sha:null},
      {path:newPath,mode:'100644',type:'blob',sha:baseSha}
    ]});
    const next=await request('commits','POST',{message:'Rename '+id+' to '+target,tree:tree.sha,parents:[parent]});
    await request('refs/heads/main','PATCH',{sha:next.sha,force:false});
    return {baseSha,commitSha:next.sha};
  };
  return contents;
}
function splitFile(file) {
  if (file?.type !== 'file' || file.encoding !== 'base64' || file.size > LIMIT || !SHA.test(file.sha)) fail(422,'unsupported_file');
  const binary=atob(file.content);
  const bytes=new Uint8Array(binary.length);
  for(let i=0;i<bytes.length;i++)bytes[i]=binary.charCodeAt(i);
  const source = new TextDecoder('utf-8',{fatal:true}).decode(bytes);
  const match = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*\r?\n([\s\S]*)$/.exec(source);
  if (!match) fail(422,'invalid_frontmatter');
  const doc = parseDocument(match[1]);
  if (doc.errors.length) fail(422,'invalid_frontmatter');
  return {doc,body:match[2]};
}
function fromFile(file,page) {
  const {doc,body}=splitFile(file);
  const meta = doc.toJS({maxAliasCount:20});
  if(page) return pageFields({title:meta?.title,description:meta?.description??'',eyebrow:meta?.eyebrow??'',note:meta?.note??'',body});
  if (!meta || typeof meta.title !== 'string' || !Array.isArray(meta.tags ?? [])) fail(422,'invalid_frontmatter');
  return {title:meta.title,description:meta.description ?? '',date:String(meta.date),category:meta.category ?? '随笔',tags:meta.tags ?? [],body};
}
function toSource(fields,previous,withdrawnHead) {
  const head=previous ? splitFile(previous).doc : withdrawnHead ? parseDocument(withdrawnHead) : null;
  const {body,...meta} = fields;
  let yaml;
  if (head) {
    for (const [k,v] of Object.entries(meta)) head.set(k,v);
    if (head.has('draft')) head.set('draft',false);
    yaml = head.toString();
  } else yaml = stringify(meta);
  return '---\n'+yaml+'---\n'+body;
}
function pageFields(input,publish=false) {
  const data={};
  for(const [name,max] of Object.entries({title:240,description:2000,eyebrow:240,note:2000,body:LIMIT})){
    if(typeof input?.[name]!=='string' || input[name].length>max) fail(400,'invalid_fields');
    data[name]=name==='body'?input[name]:input[name].trim();
  }
  if(utf8.encode(JSON.stringify(data)).length>LIMIT) fail(413,'too_large');
  if(publish && (!data.title || !data.body.trim())) fail(400,'page_fields_required');
  return data;
}
function fields(input,publish=false) {
  if (!input || typeof input !== 'object') fail(400,'invalid_fields');
  const data = {};
  for (const [name,max] of Object.entries({title:240,description:2000,date:40,category:40,body:LIMIT})) {
    if (typeof input[name] !== 'string' || input[name].length > max) fail(400,'invalid_fields');
    data[name] = name === 'body' ? input[name] : input[name].trim();
  }
  if (!Array.isArray(input.tags) || input.tags.length>40 || input.tags.some(t=>typeof t!=='string' || !t.trim() || t.trim().length>40)) fail(400,'invalid_tags');
  data.tags = [...new Set(input.tags.map(t=>t.trim()))];
  if (utf8.encode(JSON.stringify(data)).length>LIMIT) fail(413,'too_large');
  if (publish) {
    if (!data.title || !data.description || !data.category || !data.body.trim()) fail(400,'required_fields');
    // Taxonomy labels become Astro route segments on the public site.
    if ([data.category,...data.tags].some(t=>/[/\\%?#<>:"|*\x00-\x1f]/.test(t) || /^\.{1,2}$/.test(t))) fail(400,'invalid_taxonomy');
    const time = Date.parse(data.date);
    if (!/^\d{4}-\d\d-\d\d(?:T[\d:.+-]+Z?)?$/.test(data.date) || !Number.isFinite(time) ||
        (data.date.length===10 && new Date(time).toISOString().slice(0,10)!==data.date) || time>Date.now()) fail(400,'invalid_date');
  }
  return data;
}
async function payload(request) {
  if (request.headers.get('Content-Type')?.split(';')[0] !== 'application/json') fail(415,'json_required');
  const reader=request.body?.getReader();
  if (!reader) fail(400,'invalid_request');
  const decoder=new TextDecoder();
  let size=0, body='';
  for (;;) {
    const {done,value}=await reader.read();
    if (done) break;
    size+=value.length;
    if(size>LIMIT+4096) {await reader.cancel(); fail(413,'too_large');}
    body+=decoder.decode(value,{stream:true});
  }
  try {
    const value=JSON.parse(body+decoder.decode());
    if (!value || typeof value!=='object' || Array.isArray(value)) throw new Error();
    return value;
  } catch { fail(400,'invalid_request'); }
}
export async function editorAPI({path,request,env,upstream,csrf,owner}) {
  const db=env.AUTH_DB;
  const get=(sql,...params)=>db.prepare(sql).bind(...params).first();
  const method=request.method;
  if (method!=='GET' && request.headers.get('X-Blog-CSRF')!==csrf) fail(403,'csrf');
  if (path==='capabilities' && method==='GET') return {canEdit:true,canPublish:appReady(env),csrf};
  if(method==='GET' && /^deployment\/[a-f0-9]{40}$/.test(path)){
    const sha=path.split('/')[1];
    const runs=await upstream('https://api.github.com/repos/Liu-LuJia/'+REPO+'/actions/workflows/deploy.yml/runs?event=push&branch=main&head_sha='+sha+'&per_page=1',{
      headers:{'User-Agent':'Lujia-deployment-status',Accept:'application/vnd.github+json'},redirect:'manual',signal:AbortSignal.timeout(8000)
    });
    if(!runs.ok)fail(503,'deployment_unavailable');
    const run=(await runs.json()).workflow_runs?.[0];
    if(!run || run.head_sha!==sha)return {state:'submitted'};
    return {state:run.status!=='completed'?'deploying':run.conclusion==='success'?'live':'failed'};
  }
  if(path==='batch' && method==='POST'){
    const input=await payload(request);
    return applyBatch({input,owner,db,get,github:()=>github(env,upstream),fail,checkSlug,fields,fromFile,splitFile,toSource});
  }
  const params=new URL(request.url).searchParams;
  if(path==='modified' && method==='GET'){
    const ids=params.getAll('slug');
    if(!ids.length || ids.length>pageSize)fail(400,'invalid_request');
    const gh=await github(env,upstream);
    const dates=[];
    for(const id of ids)dates.push(await gh.modified(id));
    return {dates};
  }
  const offset=Number(new URL(request.url).searchParams.get('offset')??0);
  if(!Number.isSafeInteger(offset) || offset<0)fail(400,'invalid_request');
  if (path==='drafts' && method==='GET') {
    const {results}=await db.prepare("SELECT slug, json_extract(data,'$.category') AS category, json_extract(data,'$.tags') AS labels, json_extract(data,'$._target') AS target, json_extract(data,'$.title') AS title, json_extract(data,'$.date') AS date, json_extract(data,'$._count') AS count, CASE WHEN json_extract(data,'$._count') IS NULL AND length(CAST(data AS BLOB)) < 120000 THEN json_extract(data,'$.body') END AS legacy_body, modified, revision, base_sha AS baseSha FROM article_draft WHERE owner=? ORDER BY modified DESC, slug LIMIT ? OFFSET ?").bind(owner,pageSize+1,offset).all();
    const items=results.slice(0,pageSize);
    for(const item of items){
      if(item.count==null){
        // Keep older, very large drafts below D1's per-result limits.
        const body=item.legacy_body ?? (await get("SELECT json_extract(data,'$.body') AS body FROM article_draft WHERE owner=? AND slug=? AND revision=?",owner,item.slug,item.revision))?.body;
        if(body!=null)item.count=wordCount(body);
      }
      item.tags=JSON.parse(item.labels || '[]');delete item.labels;
      delete item.legacy_body;
    }
    return {items,next:results.length>pageSize?offset+pageSize:null};
  }
  if (path==='posts' && method==='GET') {
    const gh=await github(env,upstream);
    const files=await gh(null);
    if (!Array.isArray(files) || files.length>=1000) fail(503,'directory_limit');
    const articles=files.filter(f=>f.type==='file' && /^[a-z0-9]+(?:-[a-z0-9]+)*\.md$/.test(f.name) && f.name.length<=93);
    const entries=articles.slice(offset,offset+pageSize);
    const ids=entries.map(entry=>entry.name.slice(0,-3));
    async function draftRevisions(){
      if(!ids.length)return new Map();
      const placeholders=ids.map(()=>'?').join(',');
      const {results}=await db.prepare('SELECT slug,revision FROM article_draft WHERE owner=? AND slug IN ('+placeholders+')').bind(owner,...ids).all();
      return new Map(results.map(row=>[row.slug,row.revision]));
    }
    async function summary(entry){
      const slug=entry.name.slice(0,-3);
      let sha=entry.sha, meta=summaries.get(sha);
      if(!meta){
        try {
          const file=await gh(slug);
          if(!file)return null;
          sha=file.sha;
          const fields=fromFile(file,false);
          meta={title:fields.title,date:fields.date,category:fields.category,tags:fields.tags,count:wordCount(fields.body)};
          if(summaries.size>=512)summaries.delete(summaries.keys().next().value);
          summaries.set(sha,meta);
        }catch(error){
          if(!(error instanceof EditorError) || ![413,422].includes(error.status))throw error;
          meta={title:slug};
        }
      }
      return {slug,...meta,baseSha:sha};
    }
    // Let fast reads advance without waiting for the slowest file in each pair.
    // Keep the previous memory bound for pages containing large/unknown blobs.
    const limit=entries.every(file=>file.size<=256*1024)?4:2;
    const items=new Array(entries.length);
    let cursor=0;
    async function readNext(){
      while(cursor<entries.length){
        const i=cursor++;
        items[i]=await summary(entries[i]);
      }
    }
    const [revisions]=await Promise.all([draftRevisions(),...Array.from({length:Math.min(limit,entries.length)},readNext)]);
    return {items:items.filter(Boolean).map(item=>({...item,revision:revisions.get(item.slug)??0})),
      next:articles.length>offset+pageSize?offset+pageSize:null};
  }
  const parts=path.split('/');
  if (parts.length!==2) fail(404,'not_found');
  const [action,id]=parts;
  const page=pages.has(id);
  if(!page) checkSlug(id);
  if(page && action==='delete') fail(405,'method');
  const validate=page ? pageFields : fields;
  const columns=action==='document' || action==='publish' ? 'data, revision, base_sha' : 'revision, base_sha';
  const extra=action==='save'?", json_extract(data,'$._head') AS original_head":'';
  const row=await get('SELECT '+columns+extra+' FROM article_draft WHERE owner=? AND slug=?',owner,id);
  if (action==='document' && method==='GET') {
    if (row) {
      const fields=JSON.parse(row.data);delete fields._count;
      const target=row.base_sha ? fields._target : undefined;
      delete fields._target;delete fields._head;
      return {draft:true,fields,revision:row.revision,baseSha:row.base_sha,target};
    }
    const gh=await github(env,upstream), file=await gh(id);
    if (!file) fail(404,'not_found');
    return {draft:false,fields:fromFile(file,page),revision:0,baseSha:file.sha};
  }
  if (method!=='POST') fail(405,'method');
  const input=await payload(request);
  const rev=input.revision;
  if (!Number.isSafeInteger(rev) || rev<0 || rev!== (row?.revision ?? 0)) fail(409,'draft_conflict');
  if (action==='save') {
    const normalized=validate(input.fields);
    const base=input.baseSha;
    if (page && !SHA.test(base??'')) fail(409,'repository_conflict');
    if (base!==null && (typeof base!=='string' || !SHA.test(base))) fail(400,'invalid_base');
    if (row && base!==row.base_sha) fail(409,'draft_conflict');
    // Random revisions avoid ABA when a deleted draft is recreated in another tab.
    const version=crypto.getRandomValues(new Uint32Array(1))[0]+1;
    const stamp=Date.now();
    if(input.newSlug!==undefined && base!==null){
      checkSlug(input.newSlug);
      if(page || id===input.newSlug)fail(400,'invalid_slug');
      normalized._target=input.newSlug;
    }
    if(row?.original_head)normalized._head=row.original_head;
    const data=JSON.stringify({...normalized,_count:wordCount(normalized.body)});
    if(utf8.encode(data).length>LIMIT)fail(413,'too_large');
    if(input.newSlug!==undefined && base===null){
      checkSlug(input.newSlug);
      if(!row || page || base!==null)fail(409,'draft_conflict');
      if(appReady(env) && await (await github(env,upstream))(input.newSlug))fail(409,'slug_taken');
      const moved=await get('UPDATE OR IGNORE article_draft SET slug=?,data=?,revision=?,modified=? WHERE owner=? AND slug=? AND revision=? AND base_sha IS NULL AND busy_until<=? RETURNING revision',
        input.newSlug,data,version,stamp,owner,id,rev,stamp);
      if(!moved){
        if(await get('SELECT 1 FROM article_draft WHERE owner=? AND slug=?',owner,input.newSlug))fail(409,'slug_taken');
        fail(409,'draft_conflict');
      }
      return {revision:moved.revision};
    }
    const saved=row ? await get('UPDATE article_draft SET data=?,revision=?,modified=? WHERE owner=? AND slug=? AND revision=? AND busy_until<=? RETURNING revision',data,version,stamp,owner,id,rev,stamp)
      : await get('INSERT INTO article_draft(owner,slug,data,revision,modified,base_sha) VALUES(?,?,?,?,?,?) ON CONFLICT DO NOTHING RETURNING revision',owner,id,data,version,stamp,base);
    if (!saved) fail(409,'draft_conflict');
    return {revision:saved.revision};
  }
  if (action==='discard') {
    if (input.confirm!==id || !row) fail(400,'confirmation_required');
    if (!await get('DELETE FROM article_draft WHERE owner=? AND slug=? AND revision=? AND busy_until<=? RETURNING revision',owner,id,rev,Date.now())) fail(409,'draft_conflict');
    return {discarded:true};
  }
  if (!['publish','delete'].includes(action)) fail(404,'not_found');
  if (input.confirm!==id) fail(400,'confirmation_required');
  const base=row ? row.base_sha : input.baseSha;
  if (action==='publish' && !row) fail(409,'draft_conflict');
  if (action==='delete' && (!SHA.test(base ?? '') || base!==input.baseSha)) fail(409,'repository_conflict');
  const until=Date.now()+120000;
  if (row && !await get('UPDATE article_draft SET busy_until=? WHERE owner=? AND slug=? AND revision=? AND busy_until<=? RETURNING revision',until,owner,id,rev,Date.now())) fail(409,'draft_conflict');
  try {
    const saved=action==='publish' ? JSON.parse(row.data) : null;
    const draft=saved ? validate(saved,true) : null;
    const gh=await github(env,upstream);
    if(saved?._target && base){
      const target=saved._target;
      checkSlug(target);
      if(page || target===id)fail(400,'invalid_slug');
      if(await get('SELECT 1 FROM article_draft WHERE owner=? AND slug=?',owner,target))fail(409,'slug_taken');
      const result=await gh.rename(id,target,base,draft);
      await get('DELETE FROM article_draft WHERE owner=? AND slug=? AND revision=? AND busy_until=? RETURNING revision',owner,id,rev,until);
      return {committed:true,slug:target,...result};
    }
    const file=await gh(id);
    const source=draft ? toSource(draft,file,saved._head) : null;
    if (source!==null && utf8.encode(source).length>LIMIT) fail(413,'too_large');
    const encoded=source===null ? null : bytes64(utf8.encode(source));
    // A retry may find the intended state already committed before D1 cleanup finished.
    const alreadyApplied=action==='publish' && file && file.content?.replace(/\s/g,'')===encoded;
    if (!alreadyApplied && (file?.sha ?? null)!==base) fail(409,'repository_conflict');
    let publishedSha=file?.sha, commitSha;
    if (!alreadyApplied) {
      const change={message:(action==='delete'?'Delete ':'Publish ')+id,branch:'main'};
      if (base) change.sha=base;
      if (encoded!==null) change.content=encoded;
      const result=await gh(id,action==='publish'?'PUT':'DELETE',change);
      publishedSha=result.content?.sha;
      commitSha=result.commit?.sha;
    }
    if (action==='publish' && !SHA.test(publishedSha ?? '')) fail(503,'repository_unavailable');
    if (row && action==='delete' && input.keepDraft===true) {
      // Deleting from the repository list leaves a private draft available for later publication.
      const version=crypto.getRandomValues(new Uint32Array(1))[0]+1;
      await get('UPDATE article_draft SET base_sha=NULL,revision=?,busy_until=0 WHERE owner=? AND slug=? AND revision=? AND busy_until=? RETURNING revision',version,owner,id,rev,until);
    } else if (row) {
      await get('DELETE FROM article_draft WHERE owner=? AND slug=? AND revision=? AND busy_until=? RETURNING revision',owner,id,rev,until);
    }
    return action==='publish' ? {committed:true,baseSha:publishedSha,commitSha} : {committed:true,commitSha};
  } finally {
    if (row) await db.prepare('UPDATE article_draft SET busy_until=0 WHERE owner=? AND slug=? AND revision=? AND busy_until=?').bind(owner,id,rev,until).run();
  }
}

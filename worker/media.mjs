import {fileLimit,formats,keyPattern,publicPrefixes} from './media-shared.mjs';
import {EditorError} from './editor.mjs';

function fail(status,reason){throw new EditorError(status,reason);}
const cache=new WeakMap();
async function publicIndex(env,upstream,fresh=false){
  const hit=cache.get(env);
  if(!fresh && hit && hit.until>Date.now())return hit.refs;
  const response=await upstream(env.BLOG_URL.replace(/\/$/,'')+'/media-index.json',{
    cache:'no-store',redirect:'manual',signal:AbortSignal.timeout(8000)
  });
  if(!response.ok)fail(503,'media_index');
  const data=await response.json();
  if(data.version!==1 || !data.references || typeof data.references!=='object' || Array.isArray(data.references))fail(503,'media_index');
  cache.set(env,{refs:data.references,until:Date.now()+15000});
  return data.references;
}
function validSignature(type,bytes){
  const prefix=(seq,at=0)=>seq.every((n,i)=>bytes[at+i]===n);
  const ascii=(s,at=0)=>prefix([...s].map(c=>c.charCodeAt(0)),at);
  switch(type){
    case 'image/png':return bytes.length>=33 && prefix([137,80,78,71,13,10,26,10]) && ascii('IHDR',12);
    case 'image/jpeg':return prefix([255,216,255]) && bytes.at(-2)===255 && bytes.at(-1)===217;
    case 'image/webp':return ascii('RIFF') && ascii('WEBP',8) && ascii('VP8',12);
    case 'image/gif':return (ascii('GIF87a') || ascii('GIF89a')) && bytes.length>=14;
    case 'application/zip':return prefix([80,75,3,4]) || prefix([80,75,5,6]);
    case 'text/plain':
      try{return bytes.length>0 && !/[\u0000-\u0008\u000b\u000e-\u001f]/.test(new TextDecoder('utf-8',{fatal:true}).decode(bytes));}catch{return false;}
    case 'application/pdf':return ascii('%PDF-') && new TextDecoder().decode(bytes.subarray(-1024)).includes('%%EOF');
    default:return false;
  }
}
async function upload(request,env){
  const type=request.headers.get('Content-Type')?.toLowerCase();
  if(!Object.hasOwn(formats,type))fail(415,'media_type');
  const length=Number(request.headers.get('Content-Length'));
  if(length>fileLimit)fail(413,'media_size');
  let name;
  try{name=decodeURIComponent(request.headers.get('X-File-Name') || '').replace(/[\p{C}\\/]/gu,'').trim().slice(0,150);}catch{fail(400,'invalid_request');}
  const reader=request.body?.getReader();
  if(!reader)fail(400,'media_type');
  const chunks=[];let size=0;
  while(true){
    const {done,value}=await reader.read();
    if(done)break;
    size+=value.byteLength;
    if(size>fileLimit){await reader.cancel();fail(413,'media_size');}
    chunks.push(value);
  }
  const bytes=new Uint8Array(size);
  let at=0;
  for(const chunk of chunks){bytes.set(chunk,at);at+=chunk.length;}
  if(!validSignature(type,bytes))fail(415,'media_type');
  const id=crypto.randomUUID()+'.'+formats[type];
  const item={id,name:name || id,type,size};
  await env.MEDIA_BUCKET.put(id,bytes,{httpMetadata:{contentType:type}});
  try{
    await env.AUTH_DB.prepare('INSERT INTO author_media(id,name,type,size,created) VALUES(?,?,?,?,?)').bind(id,item.name,type,size,Date.now()).run();
  }catch(error){await env.MEDIA_BUCKET.delete(id);throw error;}
  return item;
}
async function file(env,id,isPublic){
  const object=await env.MEDIA_BUCKET.get(id);
  if(!object)fail(404,'not_found');
  const type=Object.keys(formats).find(t=>formats[t]===id.split('.').pop());
  return new Response(object.body,{headers:{'Content-Type':type,'Content-Length':String(object.size),
    'Content-Disposition':type.startsWith('image/')?'inline':'attachment; filename="'+id+'"',
    'Cache-Control':isPublic?'public, max-age=60':'private, no-store','X-Content-Type-Options':'nosniff',
    'Cross-Origin-Resource-Policy':isPublic?'cross-origin':'same-origin',
    'Referrer-Policy':'no-referrer','Content-Security-Policy':"default-src 'none'; sandbox"}});
}
export async function publicMedia(id,env,upstream){
  if(!keyPattern.test(id) || !env.MEDIA_BUCKET)fail(404,'not_found');
  const index=await publicIndex(env,upstream);
  if(!Array.isArray(index[id]) || !index[id].length)fail(404,'not_found');
  return file(env,id,true);
}
export async function authorMedia({path,request,env,owner,upstream}){
  if(!env.MEDIA_BUCKET)fail(503,'media_config');
  const db=env.AUTH_DB,method=request.method;
  if(path==='media' && method==='POST')return upload(request,env);
  if(path==='media' && method==='GET'){
    const offset=Number(new URL(request.url).searchParams.get('offset') || 0);
    if(!Number.isSafeInteger(offset) || offset<0)fail(400,'invalid_request');
    const {results}=await db.prepare('SELECT id,name,type,size FROM author_media WHERE removed=0 ORDER BY created DESC,id LIMIT 31 OFFSET ?').bind(offset).all();
    return {items:results.slice(0,30),next:results.length>30?offset+30:null};
  }
  const [,action,id]=path.split('/');
  if(!keyPattern.test(id) || path!=='media/'+action+'/'+id)fail(404,'not_found');
  if(action==='file' && method==='GET')return file(env,id,false);
  if(!(action==='references' && method==='GET' || action==='remove' && method==='POST'))fail(405,'method');
  const item=await db.prepare('SELECT id FROM author_media WHERE id=? AND removed=0').bind(id).first();
  if(!item)fail(404,'not_found');
  const index=await publicIndex(env,upstream,true);
  const urls=publicPrefixes.map(prefix=>prefix+id);
  const {results}=await db.prepare('SELECT slug FROM article_draft WHERE owner=? AND (instr(data,?)>0 OR instr(data,?)>0) ORDER BY slug').bind(owner,...urls).all();
  const refs={published:index[id] || [],drafts:results.map(r=>r.slug)};
  if(method==='GET')return refs;
  if(refs.published.length || refs.drafts.length)fail(409,'media_used');
  // Keep private bytes recoverable: an in-flight Pages build or another tab can still introduce a reference.
  const changed=await db.prepare('UPDATE author_media SET removed=1 WHERE id=? AND removed=0 AND NOT EXISTS (SELECT 1 FROM article_draft WHERE owner=? AND (instr(data,?)>0 OR instr(data,?)>0)) RETURNING id').bind(id,owner,...urls).first();
  if(!changed)fail(409,'media_used');
  return {removed:true};
}

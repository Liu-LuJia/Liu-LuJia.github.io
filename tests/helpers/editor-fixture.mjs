import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { createHash,generateKeyPairSync,verify,randomBytes } from 'node:crypto';
import assert from 'node:assert/strict';
import {route} from '../../worker/index.mjs';

export const origin='https://blog-api.liulujia.workers.dev';
export const article={title:'测试文章',description:'摘要',category:'随笔',tags:['数学'],body:'## 公式\n\n$x^2$\n',date:'2020-01-01'};
export function fixture(){
  const blobs=new Map(),commits=[];
  let pendingTree;
  const sql=new DatabaseSync(':memory:');
  sql.exec(readFileSync(new URL('../../worker/schema.sql',import.meta.url),'utf8'));
  sql.exec(readFileSync(new URL('../../worker/stats-schema.sql',import.meta.url),'utf8'));
  const AUTH_DB={batch(statements){
    sql.exec('BEGIN');
    try{const results=statements.map(s=>s.read?s.all():s.run());sql.exec('COMMIT');return results;}
    catch(error){sql.exec('ROLLBACK');throw error;}
  },prepare(query){return {bind(...args){
    const statement=sql.prepare(query);
    return {read:/^SELECT /i.test(query),first:()=>statement.get(...args),run:()=>statement.run(...args),all:()=>({results:statement.all(...args)})};
  }};}};
  sql.exec(readFileSync(new URL('../../worker/media-schema.sql',import.meta.url),'utf8'));
  const objects=new Map(),publishedMedia={};
  const MEDIA_BUCKET={async put(id,bytes){objects.set(id,bytes.slice());},async delete(id){objects.delete(id);},async get(id){const body=objects.get(id);return body?{body,size:body.length}:null;}};
  const sid=randomBytes(32).toString('base64url');
  const session='__Host-blog-session='+sid;
  sql.prepare('INSERT INTO author_session VALUES(?,?,?,?)').run(createHash('sha256').update(sid).digest('base64url'),191879330,crypto.randomUUID(),Math.ceil(Date.now()/1000)+3600);
  const {publicKey,privateKey}=generateKeyPairSync('rsa',{modulusLength:2048});
  const env={AUTH_DB,MEDIA_BUCKET,BLOG_URL:'https://liu-lujia.github.io',GITHUB_OWNER:'Liu-LuJia',GITHUB_CLIENT_ID:'fixture',GITHUB_CLIENT_SECRET:'fixture',
    GH_APP_ID:'123',GH_INSTALLATION_ID:'456',GH_PRIVATE_KEY:privateKey.export({type:'pkcs1',format:'pem'})};
  const files=new Map(),writes=[];
  const put=(id,text)=>files.set(id,{type:'file',name:id+'.md',encoding:'base64',size:Buffer.byteLength(text),
    sha:createHash('sha1').update(text).digest('hex'),content:Buffer.from(text).toString('base64')});
  put('@about','---\ntitle: 关于\n---\n保持联系');
  put('@welcome','---\ntitle: 欢迎来访\n---\n欢迎阅读。');
  async function upstream(url,init){
    assert.equal(init.redirect,'manual');
    if(url==='https://liu-lujia.github.io/media-index.json')return Response.json({version:1,references:publishedMedia});
    if(url.startsWith('https://api.github.com/repos/Liu-LuJia/Liu-LuJia.github.io/actions/workflows/deploy.yml/runs?')){
      return Response.json({workflow_runs:[{head_sha:'a'.repeat(40),status:'completed',conclusion:'success'}]});
    }
    if(url==='https://api.github.com/app/installations/456/access_tokens'){
      assert.deepEqual(JSON.parse(init.body),{repositories:['Liu-LuJia.github.io'],permissions:{contents:'write'}});
      const [h,p,s]=init.headers.Authorization.slice(7).split('.');
      assert.ok(verify('RSA-SHA256',Buffer.from(h+'.'+p),publicKey,Buffer.from(s,'base64url')));
      assert.equal(JSON.parse(Buffer.from(p,'base64url')).iss,'123');
      return Response.json({token:'test-installation-access',expires_at:new Date(Date.now()+3600000).toISOString()});
    }
    assert.equal(init.headers.Authorization,'Bearer test-installation-access');
    const u=new URL(url);
    const prefix='/repos/Liu-LuJia/Liu-LuJia.github.io/contents/src/content/blog';
    assert.equal(u.origin,'https://api.github.com');
    if(u.pathname.endsWith('/commits')&&u.searchParams.has('path'))return Response.json([{commit:{committer:{date:'2026-01-01T00:00:00Z'}}}]);
    const git=u.pathname.split('/git/')[1];
    const parent='c'.repeat(40),next='d'.repeat(40);
    if(git==='ref/heads/main')return Response.json({object:{sha:parent}});
    if(git==='commits/'+parent)return Response.json({tree:{sha:'original'}});
    if(git==='blobs'){
      const staged=JSON.parse(init.body).content;
      blobs.set(createHash('sha1').update(staged).digest('hex'),staged);
      return Response.json({sha:createHash('sha1').update(staged).digest('hex')});
    }
    if(git==='trees'){
      const change=JSON.parse(init.body);
      assert.equal(change.base_tree,'original');
      pendingTree=change.tree;
      return Response.json({sha:'updated'});
    }
    if(git==='commits'){
      assert.deepEqual(JSON.parse(init.body).parents,[parent]);
      return Response.json({sha:next});
    }
    if(git==='refs/heads/main'){
      assert.equal(init.method,'PATCH');
      assert.deepEqual(JSON.parse(init.body),{sha:next,force:false});
      if(env.rejectRef)return new Response(null,{status:422});
      commits.push(pendingTree);
      for(const entry of pendingTree){
        assert.ok(entry.path.startsWith('src/content/blog/'));
        const id=entry.path.slice('src/content/blog/'.length,-3);
        if(entry.sha===null)files.delete(id);else put(id,blobs.get(entry.sha));
      }
      return Response.json({});
    }
    if(u.pathname.startsWith('/repos/Liu-LuJia/Liu-LuJia.github.io/git/blobs/')){
      const sha=u.pathname.split('/').pop();
      const blob=[...files.values()].find(f=>f.sha===sha);
      assert.ok(blob);
      return Response.json(blob);
    }
    if(u.pathname===prefix)return Response.json([...files.entries()].filter(([id])=>!id.startsWith('@')).map(([,file])=>file));
    const match=/^\/([a-z0-9-]+)\.md$/.exec(u.pathname.slice(prefix.length));
    const page=/^\/repos\/Liu-LuJia\/Liu-LuJia.github.io\/contents\/src\/site-content\/(about|welcome)\.md$/.exec(u.pathname);
    assert.ok(page || (u.pathname.startsWith(prefix)&&match));
    const id=page?'@'+page[1]:match[1],file=files.get(id);
    if(init.method==='GET'){
      if(!file)return new Response(null,{status:404});
      if(file.size>1048576)return Response.json({...file,encoding:'none',content:''});
      return Response.json(file);
    }
    const change=JSON.parse(init.body);
    assert.equal(change.branch,'main');
    if(file?.sha!==change.sha)return new Response(null,{status:409});
    writes.push({method:init.method,id});
    if(init.method==='PUT')put(id,Buffer.from(change.content,'base64').toString());
    else if(init.method==='DELETE')files.delete(id);
    else throw Error('unexpected method');
    return Response.json({content:files.get(id)??null,commit:{sha:'a'.repeat(40)}});
  }
  const send=(path,body,extra={})=>route(new Request(origin+'/v2/editor/'+path,{
    method:body===undefined?'GET':'POST',headers:{Cookie:session,Origin:origin,'Content-Type':'application/json',...extra},
    body:body===undefined?undefined:JSON.stringify(body)}),env,upstream);
  return {commits,sql,env,session,publishedMedia,files,writes,put,upstream,send};
}

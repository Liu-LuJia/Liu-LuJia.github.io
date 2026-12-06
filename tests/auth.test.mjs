import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { route } from '../worker/index.mjs';

const api='https://blog-api.liulujia.workers.dev', blog='https://liu-lujia.github.io';
function setup() {
  const sql=new DatabaseSync(':memory:');
  sql.exec(readFileSync(new URL('../worker/schema.sql',import.meta.url),'utf8'));
  const db={
    prepare(query) {return {bind(...args) {const s=sql.prepare(query);return {first:()=>s.get(...args),run:()=>s.run(...args)};}};},
    batch(stmts) {sql.exec('BEGIN');try {for(const s of stmts) s.run();sql.exec('COMMIT');}catch(e){sql.exec('ROLLBACK');throw e;}}
  };
  const env={BLOG_URL:blog,GITHUB_OWNER:'Liu-LuJia',AUTH_DB:db,GITHUB_CLIENT_ID:'fixture',GITHUB_CLIENT_SECRET:'fixture'};
  const display=crypto.randomUUID();
  let user={id:191879330,login:'Liu-LuJia'}, challenge;
  const github=async(url,options)=>{
    if(url.endsWith('/access_token')){
      const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(options.body.get('code_verifier')));
      assert.equal(Buffer.from(hash).toString('base64url'),challenge);
      return Response.json({access_token:'fixture-access',scope:'read:user'});
    }
    assert.equal(url,'https://api.github.com/user');
    assert.equal(options.headers.Authorization,'Bearer fixture-access');
    return Response.json(user);
  };
  const call=(path,init)=>route(new Request(api+path,init),env,github);
  const start=async()=>{
    const r=await call('/v2/login',{method:'POST',headers:{Origin:blog},body:new URLSearchParams({display})});
    assert.equal(r.status,303);
    const u=new URL(r.headers.get('location'));
    challenge=u.searchParams.get('code_challenge');
    assert.equal(u.searchParams.get('code_challenge_method'),'S256');
    const cookie=r.headers.getSetCookie()[0].split(';')[0];
    return {callback:'/auth/callback?code=fixture&state='+u.searchParams.get('state'),cookie};
  };
  const finish=({callback,cookie})=>call(callback,{headers:{Cookie:cookie}});
  const peek=()=>call('/v2/display',{method:'POST',headers:{Origin:blog},body:display});
  return {sql,call,start,finish,peek,display,setUser:u=>{user=u;}};
}

test('OAuth, display-only CORS, owner session, read-only capabilities and revocation',async()=>{
  const f=setup();
  assert.equal((await (await f.peek()).json()).active,false);
  const flow=await f.start();
  assert.equal((await f.call(flow.callback)).status,400);
  const result=await f.finish(flow);
  assert.equal(result.headers.get('location'),blog+'/admin/');
  const header=result.headers.getSetCookie().find(s=>s.startsWith('__Host-blog-session='));
  assert.match(header,/HttpOnly; Secure; SameSite=Lax/);
  const Cookie=header.split(';')[0], headers={Cookie};
  assert.equal((await f.finish(flow)).status,400);
  const hint=await f.peek();
  assert.deepEqual(Object.keys(await hint.clone().json()).sort(),['active','expiresAt']);
  assert.equal((await hint.json()).active,true);
  assert.equal(hint.headers.get('access-control-allow-origin'),blog);
  assert.equal(hint.headers.has('access-control-allow-credentials'),false);
  assert.equal((await f.call('/v2/session?display='+f.display)).status,401);
  assert.equal((await f.call('/v2/session',{headers:{...headers,Origin:blog}})).status,403);
  assert.equal((await (await f.call('/v2/session',{headers})).json()).githubUserId,191879330);
  assert.deepEqual(await (await f.call('/v2/editor/capabilities',{headers})).json(),{canEdit:false,canPublish:false});
  assert.equal((await f.call('/v2/editor/posts',{method:'POST',headers})).status,404);
  assert.equal((await f.call('/v2/logout',{method:'POST',headers})).status,403);
  assert.equal((await f.call('/v2/logout',{headers})).status,405);
  assert.equal((await f.call('/v2/logout',{method:'POST',headers:{Cookie,Origin:api}})).status,303);
  assert.equal((await f.call('/v2/author',{headers})).status,401);
  assert.equal((await (await f.peek()).json()).active,false);
  f.sql.close();
});

test('deny wrong owner ID, wrong username, expired flow/session and foreign origin',async()=>{
  const f=setup();
  assert.equal((await f.call('/v2/login',{method:'POST',headers:{Origin:'https://example.org'}})).status,403);
  for (const user of [{id:1,login:'Liu-LuJia'},{id:191879330,login:'someone-else'}]) {
    f.setUser(user);
    assert.equal((await f.finish(await f.start())).status,403);
  }
  const stale=await f.start();
  f.sql.exec('UPDATE oauth_attempt SET expires=0');
  assert.equal((await f.finish(stale)).status,400);
  f.setUser({id:191879330,login:'Liu-LuJia'});
  const r=await f.finish(await f.start());
  const Cookie=r.headers.getSetCookie()[0].split(';')[0];
  f.sql.exec('UPDATE author_session SET expires=0');
  assert.equal((await f.call('/v2/session',{headers:{Cookie}})).status,401);
  assert.equal((await (await f.peek()).json()).active,false);
  f.sql.close();
});

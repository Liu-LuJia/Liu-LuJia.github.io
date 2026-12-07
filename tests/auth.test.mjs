import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { route } from '../worker/index.mjs';

const api='https://blog-api.liulujia.workers.dev', blog='https://liu-lujia.github.io';
function setup(intercept) {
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
    assert.equal(options.redirect,'manual');
    const override = intercept?.(url,options);
    if (override) return override;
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
  const caps=await (await f.call('/v2/editor/capabilities',{headers})).json();
  assert.equal(caps.canEdit,true);
  assert.equal(caps.canPublish,false);
  assert.match(caps.csrf,/^[\w-]{43}$/);
  assert.equal((await f.call('/v2/editor/posts',{method:'POST',headers})).status,403);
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

test('callback diagnostics identify the failing operation without disclosing request or upstream data',async t=>{
  const lines=[];
  t.mock.method(console,'info',entry=>lines.push(entry));
  t.mock.method(console,'warn',entry=>lines.push(entry));
  const privateText='private-fixture-never-log';
  const cases=[
    ['token_exchange','redirect_refused',503,()=>new Response(null,{status:307,headers:{Location:'https://example.org/'+privateText}})],
    ['token_exchange','fetch_failed',503,()=>{throw new Error(privateText);}],
    ['token_exchange','invalid_response',503,()=>new Response(privateText)],
    ['token_exchange','exchange_refused',403,()=>Response.json({error_description:privateText})],
    ['token_exchange','scope_mismatch',403,()=>Response.json({access_token:privateText,scope:'repo'})],
    ['identity_lookup','upstream_http',503,url=>url.endsWith('/user') && new Response(privateText,{status:502})],
    ['write_session','operation_failed',503,null],
    ['consume_attempt','operation_failed',503,null]
  ];
  for(const [stage,reason,status,intercept] of cases){
    lines.length=0;
    const f=setup(intercept);
    try {
      const flow=await f.start();
      if(stage==='write_session') f.sql.exec("CREATE TRIGGER reject_session BEFORE INSERT ON author_session BEGIN SELECT RAISE(ABORT,'private-fixture-never-log'); END");
      if(stage==='consume_attempt') f.sql.exec('DROP TABLE oauth_attempt');
      const response=await f.finish(flow);
      assert.equal(response.status,status);
      assert.equal(response.headers.has('set-cookie'),false);
      const last=lines.at(-1);
      assert.equal(last.id,response.headers.get('x-auth-diagnostic'));
      assert.deepEqual([last.stage,last.reason,last.result],[stage,reason,'failed']);
      const output=JSON.stringify(lines)+await response.text();
      for(const secret of [privateText,flow.cookie.split('=')[1],new URL(api+flow.callback).searchParams.get('state'),'fixture-access','code=fixture','client_secret']){
        assert.ok(!output.includes(secret));
      }
      assert.equal(f.sql.prepare('SELECT count(*) AS n FROM author_session').get().n,0);
    } finally { f.sql.close(); }
  }
});

test('author activity renews a live session up to the absolute deadline',async t=>{
  const f=setup();t.after(()=>f.sql.close());
  const realNow=Date.now;
  let now=realNow();
  t.mock.method(Date,'now',()=>now);
  const res=await f.finish(await f.start());
  const cookie=res.headers.getSetCookie().find(c=>c.startsWith('__Host-blog-session='));
  assert.match(cookie,/Max-Age=2592000;/);
  const headers={Cookie:cookie.split(';')[0]}, day=86400000;
  const start=now;
  for(const days of [6,12,18,24,29]){
    now=start+days*day;
    assert.equal((await f.call('/v2/author',{headers})).status,200);
    assert.ok((await (await f.peek()).json()).expiresAt<=start+30*day);
  }
  now=start+30*day;
  assert.equal((await f.call('/v2/author',{headers})).status,401);
  const next=await f.finish(await f.start());
  headers.Cookie=next.headers.getSetCookie().find(c=>c.startsWith('__Host-blog-session=')).split(';')[0];
  now+=6*day;
  assert.equal((await (await f.peek()).json()).active,true);
  now+=day;
  assert.equal((await f.call('/v2/author',{headers})).status,401);
});

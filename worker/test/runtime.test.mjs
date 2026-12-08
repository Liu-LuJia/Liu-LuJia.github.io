import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { Miniflare, Log, LogLevel } from 'miniflare';

// Exercise the exported Worker, its actual fetch implementation and the local D1 binding.
// Only GitHub is stubbed. No account, network credentials or production database are used.
test('workerd callback consumes one attempt and issues one revocable author session',async t => {
  const origin='https://blog-api.liulujia.workers.dev';
  const blog='https://liu-lujia.github.io';
  let exchanges=0, identities=0;
  const references={};
  const mf=new Miniflare({
    modules:true, compatibilityDate:'2025-06-01',
    script:await readFile(new URL('../../public/downloads/blog-worker.mjs',import.meta.url),'utf8'),
    d1Databases:['AUTH_DB'],r2Buckets:['MEDIA_BUCKET'],log:new Log(LogLevel.NONE),
    bindings:{BLOG_URL:blog,GITHUB_OWNER:'Liu-LuJia',GITHUB_CLIENT_ID:'test-app',GITHUB_CLIENT_SECRET:'test-only'},
    outboundService:async request => {
      if(request.url===blog+'/media-index.json')return Response.json({version:1,references});
      if(request.url==='https://github.com/login/oauth/access_token'){
        exchanges++;
        assert.equal(request.method,'POST');
        const form=new URLSearchParams(await request.text());
        assert.equal(form.get('client_secret'),'test-only');
        assert.ok(form.get('code_verifier'));
        return Response.json({access_token:'test-only-access',scope:'read:user'});
      }
      assert.equal(request.url,'https://api.github.com/user');
      assert.equal(request.headers.get('Authorization'),'Bearer test-only-access');
      identities++;
      return Response.json({id:191879330,login:'Liu-LuJia'});
    }
  });
  t.after(()=>mf.dispose());
  const db=await mf.getD1Database('AUTH_DB');
  const schema=(await Promise.all(['schema.sql','media-schema.sql'].map(name=>readFile(new URL('../'+name,import.meta.url),'utf8')))).join('\n');
  for(const statement of schema.split(';').filter(s=>s.trim())) await db.prepare(statement).run();
  const send=(path,init={})=>mf.dispatchFetch(origin+path,{redirect:'manual',...init});
  const start=await send('/v2/login',{method:'POST',headers:{Origin:blog},body:new URLSearchParams({display:crypto.randomUUID()})});
  assert.equal(start.status,303);
  const state=new URL(start.headers.get('location')).searchParams.get('state');
  const callback='/auth/callback?code=test-code&state='+encodeURIComponent(state);
  const headers={Cookie:start.headers.get('set-cookie').split(';')[0]};
  const replies=await Promise.all([send(callback,{headers}),send(callback,{headers})]);
  assert.deepEqual(replies.map(r=>r.status).sort(),[303,400]);
  assert.equal(exchanges,1);
  assert.equal(identities,1);
  const success=replies.find(r=>r.status===303);
  assert.equal(success.headers.get('Location'),blog+'/admin/');
  const session={Cookie:success.headers.getSetCookie().find(c=>c.startsWith('__Host-blog-session=')).split(';')[0]};
  assert.equal((await send('/v2/session',{headers:session})).status,200);
  const manager=await send('/v2/author',{headers:session});
  assert.match(await manager.text(),/Markdown 正文/);
  const {csrf}=await (await send('/v2/editor/capabilities',{headers:session})).json();
  const payload='%PDF-1.4\n%%EOF';
  const uploaded=await send('/v2/editor/media',{method:'POST',headers:{...session,Origin:origin,'X-Blog-CSRF':csrf,'Content-Type':'application/pdf'},body:payload});
  assert.equal(uploaded.status,200);
  const {id}=await uploaded.json();
  assert.equal(await (await send('/v2/editor/media/file/'+id,{headers:session})).text(),payload);
  assert.equal((await send('/media/'+id)).status,404);
  references[id]=['/about/'];
  assert.equal((await send('/v2/editor/media/references/'+id,{headers:session})).status,200);
  assert.equal(await (await send('/media/'+id)).text(),payload);
  const draft={revision:0,baseSha:null,fields:{title:'D1 草稿',description:'',date:'',category:'',tags:[],body:'中文长文'.repeat(110000)}};
  const write=()=>send('/v2/editor/save/workerd',{method:'POST',headers:{...session,Origin:origin,'Content-Type':'application/json','X-Blog-CSRF':csrf},body:JSON.stringify(draft)});
  assert.deepEqual((await Promise.all([write(),write()])).map(r=>r.status).sort(),[200,409]);
  assert.equal((await (await send('/v2/editor/document/workerd',{headers:session})).json()).fields.body,draft.fields.body);
  assert.equal((await send('/v2/logout',{method:'POST',headers:{...session,Origin:origin}})).status,303);
  assert.equal((await send('/v2/session',{headers:session})).status,401);
});

import {generateKeyPairSync,createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { Miniflare, Log, LogLevel } from 'miniflare';

// Exercise the exported Worker, its actual fetch implementation and the local D1 binding.
// External responses are stubbed. No account, network credentials or production database are used.
test('workerd callback consumes one attempt and issues one revocable author session',async t => {
  const origin='https://blog-api.liulujia.workers.dev';
  const blog='https://liu-lujia.github.io';
  let exchanges=0, identities=0;
  const references={};
  const {privateKey}=generateKeyPairSync('rsa',{modulusLength:2048});
  const mf=new Miniflare({
    modules:true, compatibilityDate:'2025-06-01',
    script:await readFile(new URL('../../public/downloads/blog-worker.mjs',import.meta.url),'utf8'),
    d1Databases:['AUTH_DB'],r2Buckets:['MEDIA_BUCKET'],log:new Log(LogLevel.NONE),
    bindings:{GH_APP_ID:'123',GH_INSTALLATION_ID:'456',GH_PRIVATE_KEY:privateKey.export({type:'pkcs1',format:'pem'}),BLOG_URL:blog,GITHUB_OWNER:'Liu-LuJia',GITHUB_CLIENT_ID:'test-app',GITHUB_CLIENT_SECRET:'test-only'},
    outboundService:async request => {
      if(request.url===blog+'/post-titles.json')return Response.json({'/posts/sample/':'Sample'});
      if(request.url===blog+'/media-index.json')return Response.json({version:1,references});
      if(request.url==='https://github.com/login/oauth/access_token'){
        exchanges++;
        assert.equal(request.method,'POST');
        const form=new URLSearchParams(await request.text());
        assert.equal(form.get('client_secret'),'test-only');
        assert.ok(form.get('code_verifier'));
        return Response.json({access_token:'test-only-access',scope:'read:user'});
      }
      const url=new URL(request.url);
      if(url.pathname==='/app/installations/456/access_tokens')return Response.json({token:'test-only',expires_at:new Date(Date.now()+3600000).toISOString()});
      if(url.pathname.endsWith('/git/ref/heads/main'))return Response.json({object:{sha:'a'.repeat(40)}});
      if(url.pathname.endsWith('/contents/src/content/blog/workerd.md'))return new Response(null,{status:404});
      assert.equal(request.url,'https://api.github.com/user');
      assert.equal(request.headers.get('Authorization'),'Bearer test-only-access');
      identities++;
      return Response.json({id:191879330,login:'Liu-LuJia'});
    }
  });
  t.after(()=>mf.dispose());
  const db=await mf.getD1Database('AUTH_DB');
  const schema=(await Promise.all(['schema.sql','media-schema.sql','stats-schema.sql'].map(name=>readFile(new URL('../'+name,import.meta.url),'utf8')))).join('\n');
  for(const statement of schema.split(';').filter(s=>s.trim())) await db.prepare(statement).run();
  const send=(path,init={})=>mf.dispatchFetch(origin+path,{redirect:'manual',...init});
  const visitor=crypto.randomUUID(),event=crypto.randomUUID();
  const visit=()=>send('/v2/visit?check=1',{method:'POST',headers:{Origin:blog,'User-Agent':'Test Mobile'},
    body:JSON.stringify({page:'/',source:'direct',visitor,event})});
  assert.equal((await send('/v2/editor/stats')).status,401);
  const checks=await Promise.all([visit(),visit()]);
  assert.deepEqual(checks.map(r=>r.status),[204,204]);
  assert.deepEqual(checks.map(r=>r.headers.get('X-Blog-Reason')||r.headers.get('X-Blog-Visit')).sort(),['duplicate','page']);
  assert.equal(checks[0].headers.get('Access-Control-Allow-Origin'),blog);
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
  const stats=await (await send('/v2/editor/stats?days=30',{headers:session})).json();
  assert.deepEqual(stats.range,{uv:1,pv:1});
  assert.equal(stats.points.length,1);
  const postVisit=()=>send('/v2/visit',{method:'POST',headers:{Origin:blog,'User-Agent':'Test Mobile'},
    body:JSON.stringify({page:'/posts/sample/',source:'internal',visitor,event:postEvent})});
  const postEvent=crypto.randomUUID();
  const saved=await postVisit();
  assert.equal(saved.status,204);
  assert.equal(saved.headers.get('X-Blog-Visit'),'article');
  assert.equal((await postVisit()).headers.get('X-Blog-Visit'),'ignored');
  const ranked=await (await send('/v2/editor/stats',{headers:session})).json();
  assert.deepEqual(ranked.range,{uv:1,pv:2});
  assert.deepEqual(ranked.posts,[{label:'/posts/sample/',pv:1,title:'Sample'}]);
  const hash=createHash('sha256').update('post:/posts/sample/').digest('base64url');
  await db.prepare("INSERT INTO stats_counts VALUES(?,'post_wait',?,1)").bind(stats.today,hash).run();
  for(let i=0;i<2;i++){
    const repaired=await (await send('/v2/editor/stats',{headers:session})).json();
    assert.equal(repaired.pending,0);
    assert.equal(repaired.posts[0].pv,2);
    assert.equal(repaired.total.pv,2);
  }
  assert.equal((await send('/v2/stats',{headers:session})).status,200);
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
  const {items}=await (await send('/v2/editor/drafts',{headers:session})).json();
  const batch=await send('/v2/editor/batch',{method:'POST',headers:{...session,Origin:origin,'Content-Type':'application/json','X-Blog-CSRF':csrf},
    body:JSON.stringify({op:'category',confirm:'category',value:'整理',items})});
  assert.equal(batch.status,200);
  assert.equal((await batch.json()).changed,1);
  const result=await (await send('/v2/editor/document/workerd',{headers:session})).json();
  assert.equal(result.fields.category,'整理');
  assert.equal(result.fields.body,draft.fields.body);
  assert.notEqual(result.revision,items[0].revision);
  assert.equal((await send('/v2/logout',{method:'POST',headers:{...session,Origin:origin}})).status,303);
  assert.equal((await send('/v2/session',{headers:session})).status,401);
});

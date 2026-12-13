import test from 'node:test';
import assert from 'node:assert/strict';
import {fixture,origin} from './helpers/editor-fixture.mjs';
import {route} from '../worker/index.mjs';

const blog='https://liu-lujia.github.io';
function setup(t,catalog){
  const f=fixture();
  t.after(()=>f.sql.close());
  const upstream=async (url,init)=>{
    assert.equal(url,blog+'/post-titles.json');
    assert.equal(init.redirect,'manual');
    if(catalog)return catalog();
    return Response.json({'/posts/sample/':'Sample'});
  };
  const get=(path,headers={Cookie:f.session})=>route(new Request(origin+path,{headers}),f.env,upstream);
  const report=async(query='')=>(await get('/v2/editor/stats'+query)).json();
  const visitor=crypto.randomUUID();
  async function visit(data={},headers={},check=false){
    const req=new Request(origin+'/v2/visit'+(check?'?check=1':''),{method:'POST',headers:{Origin:blog,'User-Agent':'iPhone Mobile',...headers},
      body:JSON.stringify({page:'/',source:'direct',visitor,event:crypto.randomUUID(),...data})});
    Object.defineProperty(req,'cf',{value:{country:'SG'}});
    return route(req,f.env,upstream);
  }
  return {...f,report,get,visit,visitor};
}
test('device checks distinguish filters and commits without leaking request data',async t=>{
  const f=setup(t),logs=[];
  t.mock.method(console,'info',entry=>logs.push(entry));
  const headers={'CF-Connecting-IP':'192.0.2.19','User-Agent':'Mozilla/5.0 (Linux; Android 11; CUBOT X30) Mobile'};
  const event=crypto.randomUUID();
  const first=await f.visit({event},headers,true);
  assert.equal(first.headers.get('X-Blog-Visit'),'page');
  assert.equal(first.headers.get('Access-Control-Allow-Origin'),blog);
  assert.match(first.headers.get('Access-Control-Expose-Headers'),/X-Blog-Visit, X-Blog-Reason/);
  assert.equal(first.headers.get('Access-Control-Allow-Credentials'),null);
  assert.equal(first.headers.get('X-Blog-Stats'),'visit-delivery-1');
  const other=await f.visit({visitor:crypto.randomUUID()},headers);
  assert.equal(other.headers.get('X-Blog-Visit'),'page');
  assert.deepEqual(logs,[{event:'stats_visit_check',result:'page'}]);
  for(const [data,options,reason] of [
    [{event},headers,'duplicate'],[{}, {Cookie:f.session},'author'],
    [{},{'User-Agent':'Android CUBOT Googlebot'},'bot'],[{},{Purpose:'prefetch'},'prefetch'],
    [{visitor:'damaged'},headers,'invalid'],[{page:'/admin/'},headers,'path'],
    [{page:'/posts/missing/'},headers,'catalog']
  ]){
    const res=await f.visit(data,options,true);
    assert.equal(res.headers.get('X-Blog-Visit'),'ignored');
    assert.equal(res.headers.get('X-Blog-Reason'),reason);
    assert.deepEqual(logs.at(-1),{event:'stats_visit_check',result:reason});
  }
  assert.deepEqual((await f.report()).current,{uv:2,pv:2});
  const rejected=await f.visit({},{Origin:'null'},true);
  assert.equal(rejected.status,403);
  assert.equal(rejected.headers.get('Access-Control-Allow-Origin'),null);
});
test('write failure rolls back and retry with the same event counts once',async t=>{
  const f=setup(t),logs=[];
  t.mock.method(console,'warn',entry=>logs.push(entry));
  const data={event:crypto.randomUUID()};
  f.sql.exec("CREATE TRIGGER fail BEFORE INSERT ON stats_counts BEGIN SELECT RAISE(ABORT,'sensitive'); END");
  const failed=await f.visit(data);
  assert.equal(failed.status,503);
  assert.equal(failed.headers.get('X-Blog-Visit'),'failed');
  assert.deepEqual(logs,[{event:'stats_write_failed'}]);
  assert.deepEqual((await f.report()).current,{uv:0,pv:0});
  f.sql.exec('DROP TRIGGER fail');
  await f.visit(data);await f.visit(data);
  assert.deepEqual((await f.report()).current,{uv:1,pv:1});
});
test('cold outage preserves totals and repairs verified ranks once after retry',async t=>{
  const logs=[];
  t.mock.method(console,'warn',entry=>logs.push(entry));
  const responses=[
    ()=>{throw Error('private details');},
    ()=>Response.redirect('https://example.org/private'),
    ()=>new Response(null,{status:503}),
    ()=>new Response('private details'),
    ()=>Response.json([]),
    ()=>Response.json({'/posts/sample/':'Sample'})
  ];
  const f=setup(t,()=>responses.shift()());
  let clock=Date.now();
  t.mock.method(Date,'now',()=>clock);
  const post={page:'/posts/sample/',event:crypto.randomUUID()};
  for(const [stage,status] of [['fetch',undefined],['redirect',302],['http',503],['parse',200],['format',200]]){
    const res=await f.visit(post);
    assert.equal(res.status,204);
    assert.equal(res.headers.get('X-Blog-Visit'),stage==='fetch'?'pending':'ignored');
    assert.deepEqual(logs.splice(0),[{event:'stats_catalog_failed',stage,status}]);
    assert.equal((await f.report()).pending,1);
    assert.equal((await f.report()).total.pv,1);
    assert.deepEqual((await f.report()).posts,[]);
    clock+=31000;
  }
  assert.ok(!JSON.stringify(f.sql.prepare("SELECT * FROM stats_counts").all()).includes(post.page));
  await Promise.all([f.report(),f.report()]);
  assert.equal((await f.report()).pending,0);
  assert.deepEqual((await f.report()).posts,[{label:post.page,pv:1,title:'Sample'}]);
  assert.equal((await f.report()).total.pv,1);
});
test('last good public catalog survives a transient outage, unknown slugs never rank',async t=>{
  let ok=true,clock=Date.now();
  const f=setup(t,()=>ok?Response.json({'/posts/sample/':'Sample'}):new Response(null,{status:503}));
  t.mock.method(Date,'now',()=>clock);
  t.mock.method(console,'warn',()=>{});
  await f.visit({page:'/posts/sample/'});
  ok=false;clock+=121000;
  await f.visit({page:'/posts/sample/'});
  await f.visit({page:'/posts/forged/'});
  assert.equal((await f.report()).pending,1);
  ok=true;clock+=31000;
  assert.deepEqual((await f.report()).posts,[{label:'/posts/sample/',pv:2,title:'Sample'}]);
  assert.ok(!JSON.stringify(f.sql.prepare('SELECT * FROM stats_counts').all()).includes('forged'));
  clock+=8*86400000;
  await f.visit();
  assert.equal(f.sql.prepare("SELECT count(*) n FROM stats_counts WHERE kind='post_wait'").get().n,0);
});
test('statistics are owner-only, no cross-site reads or fabricated history',async t=>{
  const f=setup(t);
  for(const path of ['/v2/stats','/v2/stats.js','/v2/editor/stats','/v2/editor/stats?summary=1']){
    assert.equal((await f.get(path,{})).status,401);
    assert.equal((await f.get(path,{Origin:blog,Cookie:f.session})).status,403);
    const res=await f.get(path);
    assert.equal(res.status,200);
    assert.equal(res.headers.get('Cache-Control'),'no-store');
    assert.equal(res.headers.get('Access-Control-Allow-Origin'),null);
  }
  const stats=await f.report();
  assert.deepEqual(stats.total,{since:null,pv:0,uv:0});
  assert.deepEqual(stats.points,[]);
  for(const q of ['days=8','start=2025-02-30','start=2999-01-01','start=1999-01-01','end=not-a-date'])
    assert.equal((await f.get('/v2/editor/stats?'+q)).status,400);
});
test('non-article views count only sitewide and the first article view ranks immediately',async t=>{
  const f=setup(t);
  await f.visit();
  await f.visit({page:'/archive/',source:'internal'});
  const before=await f.report();
  assert.deepEqual(before.range,{uv:1,pv:2});
  assert.deepEqual(before.posts,[]);
  await f.visit({page:'/posts/sample/',source:'internal'});
  assert.deepEqual((await f.report()).posts,[{label:'/posts/sample/',pv:1,title:'Sample'}]);
});
test('UTC+8 midnight, distinct browsers across days, dimensions, retention and cumulative UV',async t=>{
  const f=setup(t);
  const base=Date.parse('2026-01-01T15:59:59Z');
  let stamp=base;
  t.mock.method(Date,'now',()=>stamp);
  f.sql.prepare('UPDATE author_session SET expires=?').run(Math.floor(stamp/1000)+400*86400);
  await f.visit({page:'/posts/sample/',source:'github.com'});
  stamp+=2000;
  await f.visit({page:'/posts/sample/',source:'internal'});
  await f.visit({visitor:crypto.randomUUID()},{'User-Agent':'Desktop'});
  for(const n of [7,30,90]){
    const data=await f.report('?days='+n);
    assert.deepEqual(data.total,{since:'2026-01-01',pv:3,uv:2});
    assert.deepEqual(data.current,{pv:2,uv:2});
    assert.deepEqual(data.range,{pv:3,uv:2});
    assert.deepEqual(data.points.map(p=>p.uv),[1,2]);
    assert.deepEqual(data.posts,[{label:'/posts/sample/',pv:2,title:'Sample'}]);
    assert.equal(data.device[0].label,'手机');
    assert.equal(data.country[0].label,'SG');
    assert.equal(data.source.length,3);
  }
  assert.deepEqual((await f.report('?start=2026-01-01&end=2026-01-01')).range,{pv:1,uv:1});
  stamp+=366*86400000;
  await f.visit();
  const later=await f.report();
  assert.equal(later.total.uv,2);assert.equal(later.total.pv,4);
  assert.equal(later.points.length,7);assert.equal(later.points[0].pv,0);
  assert.equal(f.sql.prepare('SELECT count(*) n FROM stats_days').get().n,1);
  assert.equal(f.sql.prepare("SELECT count(*) n FROM stats_counts WHERE kind='post'").get().n,0);
});
test('replays, automation, invalid paths, author cookies and rate limiting',async t=>{
  const f=setup(t);
  assert.equal((await f.visit({},{Origin:'https://example.org'})).status,403);
  for(const headers of [{Cookie:f.session},{'User-Agent':'Googlebot'},{'Sec-Purpose':'prefetch'}])await f.visit({},headers);
  for(const page of ['/admin/','/posts/unknown/','/recite/','/search/?q=private','/auth/callback'])await f.visit({page});
  assert.equal((await f.report()).total.pv,0);
  const event=crypto.randomUUID();
  await Promise.all([f.visit({event}),f.visit({event})]);
  assert.equal((await f.report()).total.pv,1);
  const ip='192.0.2.32';
  for(let i=0;i<33;i++)await f.visit({},{'CF-Connecting-IP':ip});
  t.mock.method(console,'info',()=>{});
  assert.equal((await f.visit({},{},true)).headers.get('X-Blog-Reason'),'limit');
  assert.equal((await f.report('?summary=1')).pv,30);
  for(const table of ['stats_counts','stats_gate','stats_days','stats_unique']){
    const stored=JSON.stringify(f.sql.prepare('SELECT * FROM '+table).all());
    for(const raw of [ip,event,f.visitor,'iPhone Mobile'])assert.ok(!stored.includes(raw));
  }
});

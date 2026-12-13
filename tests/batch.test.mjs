import test from 'node:test';
import assert from 'node:assert/strict';
import {fixture,article} from './helpers/editor-fixture.mjs';

async function setup(t){
  const f=fixture();
  t.after(()=>f.sql.close());
  const {csrf}=await (await f.send('capabilities')).json();
  f.write=(path,input)=>f.send(path,input,{'X-Blog-CSRF':csrf});
  f.item=async slug=>{
    const {baseSha,revision}=await (await f.send('document/'+slug)).json();
    return {slug,baseSha,revision};
  };
  f.save=async(slug,fields=article)=>{
    const input=f.files.has(slug)?await f.item(slug):{revision:0,baseSha:null};
    assert.equal((await f.write('save/'+slug,{...input,fields})).status,200);
  };
  f.batch=async(op,ids,extra={})=>{
    const items=await Promise.all(ids.map(f.item));
    return f.write('batch',{op,items,confirm:op,confirmCount:items.length,...extra});
  };
  f.source=id=>Buffer.from(f.files.get(id).content,'base64').toString();
  return f;
}
const raw='---\ntitle: Example\ndescription: Desc\ndate: 2020-01-01\ncategory: A\ntags: [a, b]\nfeatured: true\n---\nPublic\n';

test('one git commit, separate draft attributes and body, updated SHA, merge without duplicates',async t=>{
  const f=await setup(t);
  for(const id of ['one','two'])f.put(id,raw);
  await f.save('one',{...article,body:'private',category:'other',tags:['a','c']});
  const before=await f.item('one');
  const result=await f.batch('tag-replace',['one','two'],{from:'a',value:'b'});
  assert.equal((await result.json()).changed,2);
  assert.equal(f.commits.length,1);
  assert.equal(f.commits[0].length,2);
  assert.match(f.source('one'),/featured: true/);
  assert.ok(f.source('one').endsWith('\nPublic\n'));
  assert.ok(!f.source('one').includes('private'));
  assert.deepEqual((await (await f.send('document/two')).json()).fields.tags,['b']);
  assert.equal((await f.write('batch',{op:'delete',items:[before],confirm:'delete',confirmCount:1})).status,409);
  await f.batch('category',['one','two'],{from:'A',value:'未分类'});
  const doc=await (await f.send('document/one')).json();
  assert.equal(doc.fields.category,'other');
  assert.deepEqual(doc.fields.tags,['b','c']);
  assert.equal(doc.fields.body,'private');
  assert.equal(doc.baseSha,f.files.get('one').sha);
  assert.match(f.source('one'),/未分类/);
  assert.equal((await f.batch('publish',['one'])).status,200);
  assert.ok(f.source('one').endsWith('private'));
});

test('draft-only edits, bulk publish, withdraw, republish, delete and keep linked private work',async t=>{
  const f=await setup(t),ids=['one','two'];
  for(const id of ids)await f.save(id);
  await f.batch('tag-add',ids,{value:'tag'});
  await f.batch('tag-remove',ids,{from:'数学'});
  assert.equal(f.commits.length,0);
  assert.equal((await f.batch('publish',ids)).status,200);
  assert.equal(f.commits.length,1);
  assert.match(f.source('two'),/tag/);
  await f.save('one',{...article,body:'unpublished'});
  assert.equal((await f.batch('withdraw',ids)).status,200);
  assert.equal(f.commits.length,2);
  for(const id of ids){
    assert.ok(!f.files.has(id));
    const draft=await (await f.send('document/'+id)).json();
    assert.equal(draft.baseSha,null);
    assert.equal(draft.fields.body,id==='one'?'unpublished':article.body);
  }
  await f.batch('publish',['one']);
  await f.save('one',{...article,body:'keep'});
  assert.equal((await f.batch('delete',ids)).status,200);
  assert.ok(!f.files.has('one'));
  assert.equal((await (await f.send('document/one')).json()).fields.body,'keep');
  assert.equal((await f.send('document/two')).status,404);
});

test('reject CSRF, invalid paths, missing confirmation, concurrent writes and ref rejection',async t=>{
  const f=await setup(t);
  await f.save('one');await f.save('two');
  const items=await Promise.all(['one','two'].map(f.item));
  const input={op:'publish',confirm:'publish',items};
  assert.equal((await f.send('batch',input)).status,403);
  assert.equal((await f.send('batch',input,{Cookie:''})).status,401);
  assert.equal((await f.write('batch',{...input,items:[{...items[0],slug:'@about'}]})).status,400);
  assert.equal((await f.batch('delete',['one'],{confirmCount:2})).status,400);
  assert.equal((await f.batch('category',['one'],{value:'../oops'})).status,400);
  f.env.rejectRef=true;
  assert.equal((await f.write('batch',input)).status,409);
  assert.equal(f.commits.length,0);
  f.env.rejectRef=false;
  f.put('two',raw);
  assert.equal((await f.write('batch',input)).status,409);
  assert.ok(!f.files.has('one'));
  assert.equal((await f.batch('publish',['one'])).status,200);
});

test('post-commit draft failure is reported explicitly and leaves private text intact',async t=>{
  const f=await setup(t);
  f.put('one',raw);
  await f.save('one',{...article,body:'protected'});
  const batch=f.env.AUTH_DB.batch;
  let once=true;
  f.env.AUTH_DB.batch=s=>{if(once){once=false;throw Error('D1 unavailable');}return batch(s);};
  const result=await (await f.batch('category',['one'],{value:'B'})).json();
  assert.ok(result.partial && result.commitSha);
  assert.ok(!f.source('one').includes('protected'));
  assert.equal((await (await f.send('document/one')).json()).fields.body,'protected');
});

test('withdraw and edit retain extra frontmatter on both publish paths',async t=>{
  const f=await setup(t);
  for(const id of ['first','second'])f.put(id,raw);
  assert.ok((await f.batch('withdraw',['first','second'])).ok);
  const item=await f.item('first');
  assert.ok((await f.write('save/first',{...item,fields:article})).ok);
  const {revision}=await f.item('first');
  assert.ok((await f.write('publish/first',{revision,confirm:'first'})).ok);
  assert.ok((await f.batch('publish',['second'])).ok);
  for(const id of ['first','second'])assert.match(f.source(id),/featured: true/);
});

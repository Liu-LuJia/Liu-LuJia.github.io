import test from 'node:test';
import assert from 'node:assert/strict';
import {fixture,article} from './helpers/editor-fixture.mjs';
async function editor(t){
  const f=fixture();t.after(()=>f.sql.close());
  const {csrf}=await (await f.send('capabilities')).json();
  f.write=(p,b)=>f.send(p,b,{'X-Blog-CSRF':csrf});
  return f;
}
test('owner-only private drafts, CSRF, path confinement, optimistic save and discard',async t=>{
  const f=await editor(t);
  const data={fields:article,revision:0,baseSha:null};
  for(const path of ['drafts','document/note','posts'])assert.equal((await f.send(path,undefined,{Cookie:''})).status,401);
  assert.equal((await f.send('save/note',data)).status,403);
  assert.equal((await f.send('save/note',data,{Origin:'https://liu-lujia.github.io'})).status,403);
  for(const id of ['file.md','a%2fb','%2e%2e%2fconfig','One','%5c','--'])assert.equal((await f.write('save/'+id,data)).status,400);
  const pair=await Promise.all([f.write('save/note',data),f.write('save/note',data)]);
  assert.deepEqual(pair.map(r=>r.status).sort(),[200,409]);
  const doc=await(await f.send('document/note')).json();
  assert.deepEqual(doc.fields,article);assert.equal(doc.draft,true);
  assert.equal((await(await f.send('drafts')).json()).items[0].slug,'note');
  assert.equal((await f.write('discard/note',{revision:doc.revision})).status,400);
  assert.equal((await f.write('discard/note',{revision:doc.revision,confirm:'note'})).status,200);
  assert.equal((await(await f.send('drafts')).json()).items.length,0);
  assert.deepEqual(f.writes,[]);
});
test('App-signed new post, edits preserve metadata, stale SHA prevents update and delete',async t=>{
  const f=await editor(t),id='first';
  const save=async(doc)=> (await f.write('save/'+id,doc)).json();
  const publish=(revision)=>f.write('publish/'+id,{revision,confirm:id});
  let {revision}=await save({fields:article,baseSha:null,revision:0});
  assert.equal((await f.write('publish/'+id,{revision})).status,400);
  assert.equal((await publish(revision)).status,200);
  const original=Buffer.from(f.files.get(id).content,'base64').toString();
  f.put(id,original.replace('---\n','---\nsample: true\nfeatured: true\n'));
  const loaded=await(await f.send('document/'+id)).json();
  assert.deepEqual(loaded.fields,article);
  ({revision}=await save({...loaded,fields:{...article,title:'更新后的标题'}}));
  assert.equal((await publish(revision)).status,200);
  const updated=Buffer.from(f.files.get(id).content,'base64').toString();
  assert.match(updated,/sample: true/);assert.match(updated,/featured: true/);
  assert.match(updated,/更新后的标题/);
  const current=await(await f.send('document/'+id)).json();
  ({revision}=await save({...current,fields:{...article,body:'修改'}}));
  f.put(id,updated+'\nexternal edit');
  assert.equal((await publish(revision)).status,409);
  assert.equal((await f.write('delete/'+id,{revision,baseSha:current.baseSha,confirm:id})).status,409);
  assert.equal((await(await f.send('document/'+id)).json()).fields.body,'修改');
  await f.write('discard/'+id,{revision,confirm:id});
  const latest=await(await f.send('document/'+id)).json();
  assert.equal((await f.write('delete/'+id,{revision:0,baseSha:latest.baseSha,confirm:id})).status,200);
  assert.deepEqual(f.writes.map(w=>w.method),['PUT','PUT','DELETE']);
});
test('validation failure and occupied draft lease preserve private content',async t=>{
  const f=await editor(t);
  const {revision}=await(await f.write('save/note',{fields:{...article,title:''},revision:0,baseSha:null})).json();
  assert.equal((await f.write('publish/note',{revision,confirm:'note'})).status,400);
  f.sql.exec('UPDATE article_draft SET busy_until=9999999999999');
  for(const action of ['save','discard','publish']){
    assert.equal((await f.write(action+'/note',{fields:article,revision,baseSha:null,confirm:'note'})).status,409);
  }
  assert.equal(f.writes.length,0);
});
test('long UTF-8 articles survive autosave, GitHub blob reads, updates and oversized retries',async t=>{
  const f=await editor(t), id='long-note';
  const fields={...article,body:'一段用于回归测试的中文。\n'.repeat(39000)};
  assert.ok(Buffer.byteLength(fields.body)>1048576);
  let data={fields,baseSha:null,revision:0};
  for(let i=0;i<2;i++){
    const saved=await f.write('save/'+id,data);
    assert.equal(saved.status,200);
    const {revision}=await saved.json();
    const tooBig=await f.write('save/'+id,{...data,fields:{...fields,body:'文'.repeat(640000)},revision});
    assert.equal(tooBig.status,413);
    assert.equal((await(await f.send('document/'+id)).json()).fields.body,data.fields.body);
    const published=await f.write('publish/'+id,{revision,confirm:id});
    assert.equal(published.status,200);
    const doc=await(await f.send('document/'+id)).json();
    assert.equal(doc.baseSha,(await published.json()).baseSha);
    assert.equal(doc.fields.body,data.fields.body);
    data={...doc,fields:{...doc.fields,body:doc.fields.body+'尾注'}};
  }
  assert.deepEqual(f.writes.map(w=>w.method),['PUT','PUT']);
});

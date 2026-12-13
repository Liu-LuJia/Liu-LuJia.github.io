import test from 'node:test';
import assert from 'node:assert/strict';
import {fixture,origin,article} from './helpers/editor-fixture.mjs';
import {route} from '../worker/index.mjs';
import {fileLimit,publicPrefix,publicPrefixes,privatePreview} from '../worker/media-shared.mjs';
import {feedContent} from '../src/lib/feed-content.mjs';

test('private media, confirmed publication, reference checks and safe removal',async t=>{
  const f=fixture();t.after(()=>f.sql.close());
  const {csrf}=await (await f.send('capabilities')).json();
  const data=Buffer.from('%PDF-1.7\n1 0 obj\nendobj\n%%EOF');
  const call=(path,init,upstream=f.upstream)=>route(new Request(origin+path,init),f.env,upstream);
  const upload=(headers={},body=data)=>call('/v2/editor/media',{method:'POST',headers:{
    Origin:origin,Cookie:f.session,'X-Blog-CSRF':csrf,'Content-Type':'application/pdf','X-File-Name':encodeURIComponent('记录.pdf'),...headers},body});
  assert.equal((await upload({Cookie:''})).status,401);
  assert.equal((await upload({'X-Blog-CSRF':''})).status,403);
  assert.equal((await upload({Origin:'https://example.org'})).status,403);
  assert.equal((await upload({'Content-Type':'image/png'})).status,415);
  assert.equal((await upload({'Content-Type':'image/svg+xml'})).status,415);
  assert.equal((await upload({},Buffer.alloc(fileLimit+1))).status,413);
  const item=await (await upload()).json();
  assert.equal(item.name,'记录.pdf');
  for(const [type,valid,invalid] of [['text/plain',Buffer.from('笔记'),'\x00'],['application/zip',Buffer.from([80,75,5,6,...Array(18).fill(0)]),'bad']]){
    const attached=await (await upload({'Content-Type':type},valid)).json();
    const download=await call('/v2/editor/media/file/'+attached.id,{headers:{Cookie:f.session}});
    assert.match(download.headers.get('Content-Disposition'),/attachment/);
    assert.equal((await upload({'Content-Type':type},invalid)).status,415);
  }
  const second=await (await upload()).json();
  assert.notEqual(second.id,item.id);
  const key=item.id,privateURL='/v2/editor/media/file/'+key;
  assert.equal((await call('/media/'+key)).status,404);
  assert.equal((await call(privateURL)).status,401);
  const file=await call(privateURL,{headers:{Cookie:f.session}});
  assert.equal(file.headers.get('Cache-Control'),'private, no-store');
  assert.match(file.headers.get('Content-Disposition'),/attachment/);
  assert.deepEqual(Buffer.from(await file.arrayBuffer()),data);
  const save=await f.send('save/other',{revision:0,baseSha:null,fields:{...article,body:publicPrefix+key}},{'X-Blog-CSRF':csrf});
  assert.ok(save.ok);
  // Old private drafts retain their URLs and must still protect attachments.
  await f.send('save/legacy',{revision:0,baseSha:null,fields:{...article,body:publicPrefixes[1]+key}},{'X-Blog-CSRF':csrf});
  for(const prefix of publicPrefixes){
    assert.equal(privatePreview(prefix+key),'/v2/editor/media/file/'+key);
    assert.ok(feedContent('![photo]('+prefix+key+')','https://liulujia.com/posts/sample/').includes(publicPrefix+key));
  }
  const remove=()=>f.send('media/remove/'+key,{},{'X-Blog-CSRF':csrf});
  assert.equal((await remove()).status,409);
  f.publishedMedia[key]=['/posts/shared/'];
  assert.deepEqual(await (await f.send('media/references/'+key)).json(),{published:['/posts/shared/'],drafts:['legacy','other']});
  assert.equal((await call('/media/'+key)).status,200);
  f.sql.exec('DELETE FROM article_draft');
  assert.equal((await remove()).status,409);
  assert.equal((await call('/v2/editor/media/remove/'+key,{method:'POST',headers:{Origin:origin,Cookie:f.session,'X-Blog-CSRF':csrf}},()=>new Response(null,{status:503}))).status,503);
  delete f.publishedMedia[key];
  assert.ok((await remove()).ok);
  assert.equal((await call('/media/'+key)).status,404);
  const remaining=(await (await f.send('media')).json()).items.map(item=>item.id);
  assert.ok(remaining.includes(second.id) && !remaining.includes(key));
  // A simultaneous GitHub publication must survive library removal.
  f.publishedMedia[key]=['/posts/late/'];
  assert.ok((await route(new Request(publicPrefix+key),{...f.env},f.upstream)).ok);
  assert.equal((await call('/media/invalid')).status,404);
});

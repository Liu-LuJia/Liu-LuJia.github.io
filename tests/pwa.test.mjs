import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';

test('all public layouts expose the install manifest and matching PNG icon sizes',async()=>{
  const manifest=JSON.parse(await readFile('dist/manifest.webmanifest','utf8'));
  assert.deepEqual([manifest.name,manifest.short_name,manifest.display,manifest.scope,manifest.start_url,manifest.id],['Lujia','Lujia','standalone','/','/','/']);
  assert.deepEqual(manifest.icons.filter(i=>i.purpose==='any').map(i=>i.sizes).sort(),['192x192','512x512']);
  assert.ok(manifest.icons.some(i=>i.purpose==='maskable'));
  for(const i of [...manifest.icons,{src:'/icons/apple-touch-icon.png',sizes:'180x180'}]){
    const bytes=await readFile('dist'+i.src);
    assert.equal(bytes.subarray(1,4).toString(),'PNG');
    assert.equal(bytes.readUInt32BE(16)+'x'+bytes.readUInt32BE(20),i.sizes);
  }
  const posts=JSON.parse(await readFile('dist/search-index.json','utf8'));
  const paths=['/','/about/','/admin/',...posts.slice(0,1).map(post=>decodeURIComponent(post.url))];
  for(const path of paths){
    const html=await readFile('dist'+path+'index.html','utf8');
    assert.match(html,/rel="manifest" href="\/manifest.webmanifest"/);
    assert.match(html,/viewport-fit=cover/);
  }
});

async function worker() {
  const site='https://liulujia.com',handlers=new Map(),calls=[];
  let cached;
  vm.runInNewContext(await readFile('dist/sw.js','utf8'),{
    URL,self:{location:new URL(site),addEventListener:(name,fn)=>handlers.set(name,fn),
      skipWaiting:async()=>calls.push('skip'),clients:{claim:async()=>calls.push('claim')}},
    fetch:async(input,init)=>{
      calls.push(init.cache);
      if(init.cache==='only-if-cached'){
        if(!cached)throw TypeError('cache miss');
        return cached.clone();
      }
      return new Response('network');
    }
  });
  function get(path,options={}){
    let response;
    const url=new URL(path,site).href;
    const request={url,method:'GET',mode:'navigate',cache:'default',headers:new Headers(),...options};
    handlers.get('fetch')({request,respondWith:p=>{response=p;}});
    return response;
  }
  return {get,handlers,calls,cache(headers){
    cached=new Response('cached',{headers:{'Content-Type':'text/html','Date':new Date().toUTCString(),...headers}});
  }};
}

test('update takes over existing tabs without waiting for or starting speculative requests',async()=>{
  const {get,handlers,calls}=await worker();
  for(const name of ['install','activate']){
    let task;handlers.get(name)({waitUntil:p=>{task=p;}});await task;
  }
  assert.equal(handlers.has('message'),false);
  await get('/posts/example/',{mode:'cors',destination:''});
  await get('/posts/example/');
  await get('/search-index.json');
  assert.deepEqual(calls,['skip','claim','no-cache','no-cache','no-cache']);
});

test('only recent public lists can skip the network, never reloads or stale/private responses',async()=>{
  const {get,calls,cache}=await worker();
  await get('/');
  assert.deepEqual(calls,['only-if-cached','no-cache']);
  cache({});
  for(const path of ['/','/archive/','/tags/','/tags/test/','/about/']){
    assert.equal(await (await get(path)).text(),'cached');
  }
  for(const mode of ['no-cache','reload','no-store']){
    await get('/',{cache:mode});assert.equal(calls.at(-1),'no-store');
  }
  for(const headers of [{'Cache-Control':'private'},{'Cache-Control':'no-store'},{Date:'invalid'},
    {Date:new Date(Date.now()-31000).toUTCString()},{'Content-Type':'application/json'}]){
    cache(headers);await get('/');assert.equal(calls.at(-1),'no-cache');
  }
});

test('only fingerprinted static files use force-cache and author data stays outside the cache',async()=>{
  const {get,calls}=await worker();
  await get('/_astro/Base.CWJ2w6Jv.css',{mode:'cors',destination:'style'});
  assert.deepEqual(calls,['force-cache']);
  for(const path of ['/admin/','/admin/foo','/auth/callback','/drafts/a/','/v2/session','/v2/editor/drafts',
      '/?test=1','/posts/example/?preview=1','/private/','/recite/']){
    await get(path);assert.equal(calls.at(-1),'no-store');
  }
  await get('/',{headers:new Headers({Authorization:'test'})});
  assert.equal(calls.at(-1),'no-store');
  assert.equal(get('/admin/',{method:'POST'}),undefined);
  assert.equal(get('https://api.liulujia.com/v2/author'),undefined);
  assert.equal(get('https://github.com/login/oauth/authorize'),undefined);
  assert.equal(get('/_astro/plain.js',{mode:'cors',destination:'script'}),undefined);
});

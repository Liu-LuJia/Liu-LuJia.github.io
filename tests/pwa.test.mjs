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

test('service worker requests fresh documents and never handles cross-origin or mutation requests',async()=>{
  const site='https://liu-lujia.github.io', handlers=new Map(),calls=[];
  vm.runInNewContext(await readFile('dist/sw.js','utf8'),{
    URL,self:{location:new URL(site),addEventListener:(name,fn)=>handlers.set(name,fn)},
    fetch:(request,init)=>{calls.push([request.url,init.cache]);return Promise.resolve('online');}
  });
  function dispatch(url,method,mode){
    let handled=false;
    handlers.get('fetch')({request:{url,method,mode},respondWith:()=>{handled=true;}});
    return handled;
  }
  for(const path of ['/','/admin/','/posts/hello-world/','/search-index.json']){
    assert.ok(dispatch(site+path,'GET',path.endsWith('.json')?'cors':'navigate'));
  }
  for(const path of ['/auth/callback','/v2/author','/v2/editor/drafts','/v2/session','/v2/display','/v2/editor/publish/example']){
    for(const method of ['GET','POST'])assert.equal(dispatch('https://blog-api.liulujia.workers.dev'+path,method,'navigate'),false);
  }
  assert.equal(dispatch(site+'/admin/','POST','navigate'),false);
  assert.equal(dispatch('https://github.com/login/oauth/authorize','GET','navigate'),false);
  assert.ok(calls.every(([,cache])=>cache==='no-store'));assert.equal(calls.length,4);
});


test('navigation intent is public-only, consumed once and bypassed for reloads',async()=>{
  const site='https://blog.test', handlers=new Map(), calls=[];
  vm.runInNewContext(await readFile('dist/sw.js','utf8'),{
    URL,AbortSignal,setTimeout:()=>{},self:{location:new URL(site),addEventListener:(name,fn)=>handlers.set(name,fn)},
    fetch:async(input,init)=>{calls.push(init);return new Response('ok',{headers:{'Content-Type':'text/html'}});}
  });
  const source={id:'tab',url:site+'/'};
  async function warm(path){
    let wait=Promise.resolve();handlers.get('message')({source,data:{type:'public-navigation',path},waitUntil:p=>{wait=p;}});await wait;
  }
  async function navigate(cache){
    let result;handlers.get('fetch')({replacesClientId:source.id,request:{url:site+'/archive/',method:'GET',mode:'navigate',cache},respondWith:p=>{result=p;}});await result;
  }
  for(const path of ['/admin/','/v2/editor/drafts','//outside/','/posts/../admin/','/archive/?q=1'])await warm(path);
  assert.equal(calls.length,0);
  await warm('/archive/');await warm('/archive/');await navigate('default');
  assert.equal(calls.length,1);assert.equal(calls[0].credentials,'omit');assert.equal(calls[0].cache,'no-store');
  await navigate('default');assert.equal(calls.length,2);
  await warm('/archive/');await navigate('reload');assert.equal(calls.length,4);
});

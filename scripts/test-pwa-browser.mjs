import assert from 'node:assert/strict';
import https from 'node:https';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createHash, createPublicKey } from 'node:crypto';
import { chromium } from 'playwright-core';
import { fixture, origin as api } from '../tests/helpers/editor-fixture.mjs';
import worker from '../public/downloads/blog-worker.mjs';

async function checkTabWheel(page) {
  const result = await page.locator('.category-tabs').evaluate(tabs => {
    const spacer = document.createElement('div');
    spacer.style.flex = '0 0 1800px';
    tabs.append(spacer);
    const wheel = (deltaY, options={}) => {
      const e = new WheelEvent('wheel', {deltaY, bubbles:true, cancelable:true, ...options});
      tabs.firstElementChild.dispatchEvent(e);
      return [tabs.scrollLeft, e.defaultPrevented];
    };
    tabs.scrollLeft = 0;
    const steps = [wheel(-50), wheel(50), wheel(50,{ctrlKey:true}), wheel(50,{deltaX:20}), wheel(-50)];
    tabs.scrollLeft = tabs.scrollWidth;
    const edge = wheel(50)[1];
    spacer.remove();
    tabs.scrollLeft = 0;
    return {steps,edge};
  });
  assert.deepEqual(result,{steps:[[0,false],[50,true],[50,false],[50,false],[0,true]],edge:false});
}

const site='https://liulujia.com', git='https://github.com';
const hosts=[site,api,git].map(u=>new URL(u).hostname);
const mime={'.html':'text/html; charset=utf-8','.js':'text/javascript','.css':'text/css','.svg':'image/svg+xml','.webmanifest':'application/manifest+json','.png':'image/png','.json':'application/json'};
const folder=await mkdtemp(path.join(tmpdir(),'lujia-pwa-'));
const dist=path.resolve('dist');
const release=JSON.parse(await readFile(path.join(dist,'version.json'),'utf8')).build;
let server,current,homeVersion=0;
let postRequests=0;
const nativeFetch=globalThis.fetch;
async function checkVisitDelivery(context){
  const tab=await context.newPage();
  const requests=[];
  tab.on('request',r=>{if(r.url().startsWith(api+'/v2/visit'))requests.push(r.postData());});
  await tab.addInitScript(()=>{
    Object.defineProperty(crypto,'randomUUID',{value:undefined});
    localStorage.setItem('lujia-visitor-v1','broken');
    const send=window.fetch;
    let first=true;
    window.fetch=async(url,init)=>{
      const response=await send(url,init);
      if(String(url).includes('/v2/visit') && first){
        first=false;
        throw TypeError('simulated lost response after commit');
      }
      return response;
    };
  });
  await tab.goto(site+'/#visit-debug');
  await tab.locator('[data-visit-debug]').filter({hasText:'事件已记录'}).waitFor({timeout:6000});
  assert.equal(requests.length,2);
  assert.equal(requests[0],requests[1]);
  assert.equal(current.sql.prepare("SELECT SUM(n) AS pv FROM stats_counts WHERE kind='pv'").get().pv,1);
  assert.equal(await tab.evaluate(()=>localStorage.getItem('lujia-visitor-v1')),JSON.parse(requests[0]).visitor);
  await tab.close();
  const excluded=await context.newPage();
  await excluded.addInitScript(()=>localStorage.setItem('blog-author-display-v2','test-marker'));
  await excluded.route('**/v2/display',route=>route.abort());
  excluded.on('request',r=>{if(r.url().includes('/v2/visit'))requests.push(r.postData());});
  await excluded.goto(site+'/#visit-debug');
  await excluded.locator('[data-visit-debug]').filter({hasText:'作者标记'}).waitFor({timeout:5000});
  assert.equal(requests.length,2);
  await excluded.evaluate(()=>localStorage.removeItem('blog-author-display-v2'));
  await excluded.close();
  console.log('PASS legacy crypto, invalid storage, cross-origin receipt, lost response replay and author exclusion');
}
async function checkAuthorApp(context){
  const start=api+'/v2/author';
  const tab=await context.newPage();
  const cdp=await context.newCDPSession(tab);
  let installed=false;
  try{
    await tab.goto(start);
    const manifest=await cdp.send('Page.getAppManifest');
    assert.deepEqual(manifest.errors,[]);
    const data=JSON.parse(manifest.data);
    assert.deepEqual([data.id,data.start_url,data.scope,data.display],['/v2/author','/v2/author','/v2/','standalone']);
    assert.deepEqual((await cdp.send('Page.getInstallabilityErrors')).installabilityErrors,[]);
    await cdp.send('PWA.install',{manifestId:start});
    installed=true;
    await cdp.send('PWA.changeAppUserSettings',{manifestId:start,displayMode:'standalone'});
    const [app]=await Promise.all([context.waitForEvent('page'),cdp.send('PWA.launch',{manifestId:start})]);
    await app.waitForURL(start);
    await app.waitForFunction(()=>matchMedia('(display-mode: standalone)').matches);
    await app.locator('#visit-summary').click();
    await app.waitForURL(api+'/v2/stats');
    await app.locator('#posts-rank a').first().waitFor({timeout:5000});
    assert.ok(await app.evaluate(()=>matchMedia('(display-mode: standalone)').matches));
    await app.locator('header a[href="/v2/author"]').click();
    await app.locator('#new').click();
    await app.locator('#body').waitFor();
    assert.ok(await app.evaluate(()=>matchMedia('(display-mode: standalone)').matches));
    assert.deepEqual(await app.evaluate(()=>caches.keys()),[]);
    await app.close();
    console.log('PASS standalone author install, launch, ranked articles, return and editor');
  }finally{
    if(installed)await cdp.send('PWA.uninstall',{manifestId:start});
    await tab.close();
  }
}
try{
  // All three browser origins resolve to this temporary HTTPS server. No real login or repository writes.
  await writeFile(path.join(folder,'test.cnf'),'[req]\ndistinguished_name=dn\n[dn]\n');
  execFileSync('openssl',['req','-config','test.cnf','-x509','-newkey','rsa:2048','-nodes','-days','1','-subj','/CN=lujia-test','-addext','subjectAltName='+hosts.map(h=>'DNS:'+h).join(','),'-keyout','key.pem','-out','cert.pem'],{cwd:folder,stdio:'pipe'});
  const key=await readFile(path.join(folder,'key.pem')),cert=await readFile(path.join(folder,'cert.pem'));
  const pin=createHash('sha256').update(createPublicKey(cert).export({type:'spki',format:'der'})).digest('base64');
  globalThis.fetch=async(url,init)=>{
    if(url===site+'/post-titles.json')return new Response(await readFile(path.join(dist,'post-titles.json')));
    if(url===site+'/post-list.json')return new Response(await readFile(path.join(dist,'post-list.json')));
    if(url===git+'/login/oauth/access_token')return Response.json({access_token:'test-only',scope:'read:user'});
    if(url==='https://api.github.com/user')return Response.json({id:191879330,login:'Liu-LuJia'});
    return current.upstream(url,init);
  };
  const failures=[];
  server=https.createServer({key,cert},async(req,res)=>{
    try{
      const url=new URL(req.url,'https://'+req.headers.host);
      if(!hosts.includes(url.hostname))throw Error('Unexpected request host');
      if(url.origin===git){
        assert.equal(url.pathname,'/login/oauth/authorize');
        const dest=new URL(api+'/auth/callback');dest.searchParams.set('code','test-code');dest.searchParams.set('state',url.searchParams.get('state'));
        res.writeHead(302,{Location:dest.href,'Cache-Control':'no-store'}).end();return;
      }
      if(url.origin===api){
        const chunks=[];for await(const chunk of req)chunks.push(chunk);
        if(url.pathname==='/v2/visit'){
          assert.equal(req.headers.origin,site);
          assert.equal(req.headers.cookie,undefined);
          assert.equal(req.headers.referer,undefined);
          // Simulate a real browser in this isolated flow. Bot rejection is separately tested.
          req.headers['user-agent']='Mozilla/5.0 Chrome/135';
        }
        const response=await worker.fetch(new Request(url,{method:req.method,headers:req.headers,body:chunks.length?Buffer.concat(chunks):undefined}),current.env);
        if(url.pathname==='/v2/visit')assert.equal(response.status,204);
        assert.equal(response.headers.get('Cache-Control'),'no-store');
        const headers=Object.fromEntries(response.headers);
        headers['set-cookie']=response.headers.getSetCookie();
        res.writeHead(response.status,headers).end(Buffer.from(await response.arrayBuffer()));return;
      }
      if(url.pathname.startsWith('/posts/'))postRequests++;
      const file=path.resolve(dist,'.'+decodeURIComponent(url.pathname)+(url.pathname.endsWith('/')?'index.html':''));
      if(!file.startsWith(dist+path.sep))throw Error('Invalid static path');
      let body;
      try{body=await readFile(file);}catch{res.writeHead(404).end();return;}
      if(url.pathname==='/version.json')body=JSON.stringify({build:release+homeVersion});
      if(file.endsWith('.html'))body=body.toString().replace('data-blog-build="'+release+'"','data-blog-build="'+(release+homeVersion)+'"');
      if(url.pathname==='/')body=body.toString().replace('</head>','<meta name="test-version" content="'+homeVersion+'"></head>');
      res.writeHead(200,{'Content-Type':mime[path.extname(file)]??'application/octet-stream','Cache-Control':'max-age=600'}).end(body);
    }catch(e){failures.push(e);res.writeHead(500).end();}
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const mappings=hosts.map(h=>'MAP '+h+' 127.0.0.1:'+server.address().port);
  const args=['--no-proxy-server','--host-resolver-rules='+[...mappings,'MAP * ~NOTFOUND'].join(', '),'--ignore-certificate-errors-spki-list='+pin];
  for(const mobile of [false,true]){
    current=fixture();
    const context=await chromium.launchPersistentContext('',{headless:true,args,executablePath:process.env.CHROME_PATH || (process.platform==='win32'?'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe':'/usr/bin/google-chrome'),
      viewport:mobile?{width:390,height:844}:{width:1440,height:900},isMobile:mobile,hasTouch:mobile,colorScheme:mobile?'dark':'light'});
    let installed=false,cdp;
    try{
      await checkVisitDelivery(context);
      let page=await context.newPage();
      cdp=await context.newCDPSession(page);
      await page.goto(site);await page.evaluate(()=>navigator.serviceWorker.ready.then(()=>true));
      await page.waitForFunction(()=>!!navigator.serviceWorker.controller);
      const documentTime=()=>page.evaluate(()=>Math.round(performance.getEntriesByType('navigation')[0].responseEnd));
      const tabTime=await documentTime();
      const manifest=await cdp.send('Page.getAppManifest');assert.deepEqual(manifest.errors,[]);
      assert.equal(JSON.parse(manifest.data).display,'standalone');
      assert.deepEqual((await cdp.send('Page.getInstallabilityErrors')).installabilityErrors,[]);
      await cdp.send('PWA.install',{manifestId:site+'/'});
      installed=true;
      await cdp.send('PWA.changeAppUserSettings',{manifestId:site+'/',displayMode:'standalone'});
      const [app]=await Promise.all([context.waitForEvent('page'),cdp.send('PWA.launch',{manifestId:site+'/'})]);
      page=app;
      await page.waitForURL(site+'/');
      await page.waitForFunction(()=>matchMedia('(display-mode: standalone)').matches,null,{timeout:5000});
      console.log('Home responseEnd (local HTTPS, ms)',{mobile,tab:tabTime,standalone:await documentTime()});
      const visits=[];
      page.on('request',request=>{
        if(request.url()===api+'/v2/visit')visits.push(JSON.parse(request.postData()));
      });
      const welcome=await page.locator('.welcome-panel').boundingBox(),posts=await page.locator('#home-posts').boundingBox();
      assert.ok(mobile?welcome.y+welcome.height<=posts.y+1:welcome.x>=posts.x+posts.width-1);
      const initialTheme=await page.locator('html').getAttribute('data-theme');
      await page.locator('#theme-toggle').click();
      const theme=await page.locator('html').getAttribute('data-theme');assert.notEqual(theme,initialTheme);
      const savedArchive=page.waitForResponse(res=>res.url()===api+'/v2/visit' && JSON.parse(res.request().postData()).page==='/archive/',{timeout:6000});
      await page.locator('header nav a[href="/archive/"]').click();
      await page.locator('.archive-group').waitFor();
      await checkTabWheel(page);
      assert.equal((await savedArchive).status(),204);
      assert.equal(current.sql.prepare("SELECT count(*) n FROM stats_unique").get().n,1);
      assert.deepEqual(visits.map(v=>v.page),['/archive/']);
      assert.equal(visits[0].source,'internal');
      await page.goBack();
      await page.locator('#sort-posts[data-ready]').waitFor();
      await page.goForward();
      await page.locator('.archive-group').waitFor();
      await page.waitForTimeout(100);
      assert.deepEqual(visits.map(v=>v.page),['/archive/','/','/archive/']);
      assert.equal(new Set(visits.map(v=>v.visitor)).size,1);
      assert.equal(new Set(visits.map(v=>v.event)).size,3);
      const firstPost=page.locator('.archive-group li a').first();
      const searchTerm=await firstPost.count()?(await firstPost.textContent()).trim().slice(0,12):'Markdown';
      if(await firstPost.count()){
        const beforePost=postRequests;
        await firstPost.hover();
        await page.waitForTimeout(150);
        assert.equal(postRequests,beforePost,'hover must not start a speculative article request');
        const savedPost=page.waitForResponse(res=>res.url()===api+'/v2/visit' && JSON.parse(res.request().postData()).page.startsWith('/posts/'),{timeout:6000});
        const started=Date.now();
        await firstPost.click();
        await page.locator('#article-back[data-ready]').waitFor();
        console.log('Standalone click to article ready (local HTTPS, ms)',Date.now()-started);
        assert.equal(postRequests,beforePost+1,'a single click requires one article request');
        assert.equal((await savedPost).status(),204);
        const postPath=new URL(page.url()).pathname;
        assert.equal(current.sql.prepare("SELECT SUM(n) AS pv FROM stats_counts WHERE kind='post' AND label=?").get(postPath).pv,1);
        assert.equal(await page.locator('#article-back').getAttribute('href'),'/archive/');
        const adjacent=page.locator('.post-navigation a').first();
        if(await adjacent.count()){
          await adjacent.click();await page.locator('#article-back[data-ready]').waitFor();
          assert.equal(await page.locator('#article-back').getAttribute('href'),'/archive/');
        }
        // Intercept writes so the test never replaces the device clipboard.
        await page.evaluate(()=>{
          Object.defineProperty(navigator,'clipboard',{configurable:true,value:{
            writeText:async text=>{document.documentElement.dataset.copied=text;}
          }});
        });
        const share=page.getByRole('button',{name:'分享文章，复制链接'});
        await share.click();
        await page.getByRole('status').filter({hasText:'已复制文章链接'}).waitFor();
        assert.equal(await page.locator('html').getAttribute('data-copied'),site+new URL(page.url()).pathname);
        await page.getByRole('button',{name:'复制正文',exact:true}).click();
        await page.getByRole('status').filter({hasText:'已复制正文'}).waitFor();
        assert.notEqual(await page.locator('html').getAttribute('data-copied'),site+new URL(page.url()).pathname);
        await page.evaluate(()=>Object.defineProperty(navigator,'clipboard',{value:undefined}));
        const manualLink=new Promise(resolve=>page.once('dialog',async dialog=>{
          const value=dialog.defaultValue();await dialog.dismiss();resolve(value);
        }));
        await share.click();
        assert.equal(await manualLink,site+new URL(page.url()).pathname);
        await page.locator('#article-back').click();await page.locator('.archive-group').waitFor();
      }
      await page.locator('header nav a[href="/tags/"]').click();await page.locator('.tag-directory').waitFor();
      await page.locator('header nav a[href="/"]').click();await page.locator('#sort-posts[data-ready]').waitFor();
      assert.equal(await page.locator('html').getAttribute('data-theme'),theme);
      await checkTabWheel(page);
      await page.locator('#sort-posts').click();assert.equal(await page.locator('#sort-posts').getAttribute('aria-pressed'),'true');
      await page.locator('[data-toggle-search]').click();await page.locator('#header-search-input').fill(searchTerm);
      await page.waitForFunction(()=>/找到|没有/.test(document.querySelector('.search-status').textContent));
      await page.locator('[data-clear-search]').click();
      const beforeReload=visits.length;
      homeVersion++;await page.reload();
      await page.waitForTimeout(100);
      assert.equal(visits.length,beforeReload+1);
      assert.equal(visits.at(-1).page,'/');
      assert.equal(await page.locator('meta[name="test-version"]').getAttribute('content'),String(homeVersion));
      const banner=page.locator('.update-notice');
      assert.ok(await banner.isHidden());
      // Simulate two deployments while the same standalone window is open.
      for(const delay of [60000,120000]){
        homeVersion++;
        await page.evaluate(ms=>{
          const now=Date.now;
          Date.now=()=>now()+ms;
          document.dispatchEvent(new Event('visibilitychange'));
          Date.now=now;
        },delay);
        await banner.waitFor({timeout:6000});
        assert.ok(await banner.evaluate(el=>{
          const r=el.getBoundingClientRect();
          return r.left>=0 && r.right<=innerWidth && r.bottom<=innerHeight;
        }));
        if(delay===60000){
          await banner.locator('[data-later]').click();
          assert.ok(await banner.isHidden());
        }
      }
      await Promise.all([page.waitForEvent('load'),page.waitForResponse(api+'/v2/visit'),banner.locator('[data-update]').click()]);
      assert.equal(await page.locator('meta[name="test-version"]').getAttribute('content'),String(homeVersion));
      assert.ok(await banner.isHidden());
      const beforeLogin=visits.length;
      await page.locator('.site-header .brand').evaluate(link=>{for(let n=0;n<5;n++)link.click();});
      await page.waitForURL(site+'/admin/');await page.locator('#author-login button').click();
      await page.locator('#author-tools a').click();await page.locator('#new').click();
      await page.locator('#date').fill('2020-01-01');await page.locator('#slug').fill('pwa-note');await page.locator('#title').fill('独立窗口测试');
      await page.locator('#description').fill('摘要');await page.locator('#body').fill('测试正文');
      await page.waitForFunction(()=>document.getElementById('save-state').textContent.includes('草稿已保存'));
      assert.equal(current.writes.length,0);
      page.once('dialog',d=>d.accept());await page.locator('#publish').click();
      await page.waitForFunction(()=>document.getElementById('save-state').textContent.includes('文章已提交到仓库'));
      assert.deepEqual(current.writes,[{method:'PUT',id:'pwa-note'}]);
      assert.deepEqual(await page.evaluate(()=>caches.keys()),[]);
      await page.getByRole('link',{name:'返回博客'}).click();await page.getByRole('link',{name:'文章管理'}).waitFor();
      assert.deepEqual(await page.evaluate(()=>caches.keys()),[]);
      assert.equal(visits.length,beforeLogin,'author activity must not count');
      await checkAuthorApp(context);
      assert.equal(failures.length,0,failures[0]?.message);
      console.log('PASS '+(mobile?'mobile':'desktop')+' PWA installability, standalone media, fresh content, OAuth, draft, publish and return');
    }finally{
      try{if(installed)await cdp.send('PWA.uninstall',{manifestId:site+'/'});}
      finally{await context.close();current.sql.close();}
    }
  }

  // Separate Recite install/launch and interactions: no real user data or blog changes.
  for(const mobile of [false,true]){
    current=fixture();
    const context=await chromium.launchPersistentContext('',{headless:true,args,executablePath:process.env.CHROME_PATH || (process.platform==='win32'?'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe':'/usr/bin/google-chrome'),
      viewport:mobile?{width:390,height:844}:{width:1440,height:900},isMobile:mobile,hasTouch:mobile,colorScheme:mobile?'dark':'light'});
    let installed=false,cdp;
    const appId=site+'/recite/';
    try{
      let page=await context.newPage();
      // Install the blog's root worker first, then verify the narrower worker wins only inside Recite.
      await page.goto(site);await page.waitForFunction(()=>navigator.serviceWorker.controller?.scriptURL.endsWith('/sw.js'));
      await page.goto(appId);
      await page.waitForFunction(()=>navigator.serviceWorker.controller?.scriptURL.endsWith('/recite/sw.js'));
      assert.equal(await page.evaluate(async()=> (await navigator.serviceWorker.getRegistration(location.href)).scope),appId);
      cdp=await context.newCDPSession(page);
      const manifest=await cdp.send('Page.getAppManifest');assert.deepEqual(manifest.errors,[]);
      const data=JSON.parse(manifest.data);assert.equal(data.id,'/recite/');assert.equal(data.scope,'/recite/');assert.equal(data.start_url,'/recite/');assert.equal(data.display,'standalone');
      assert.deepEqual((await cdp.send('Page.getInstallabilityErrors')).installabilityErrors,[]);
      await cdp.send('PWA.install',{manifestId:appId});installed=true;
      await cdp.send('PWA.changeAppUserSettings',{manifestId:appId,displayMode:'standalone'});
      const [app]=await Promise.all([context.waitForEvent('page'),cdp.send('PWA.launch',{manifestId:appId})]);
      page=app;await page.waitForURL(appId);await page.waitForFunction(()=>matchMedia('(display-mode: standalone)').matches);
      const initialTheme=await page.locator('html').getAttribute('data-theme');
      await page.locator('#theme').click();
      const theme=await page.locator('html').getAttribute('data-theme');assert.notEqual(theme,initialTheme);
      assert.equal(await page.locator('#appThemeColor').getAttribute('content'),theme==='dark'?'#262626':'#f6f6f6');
      await page.locator('#newDoc').click();await page.locator('#title').fill('PWA 测试');
      await page.locator('#source').fill('甲乙丙丁');
      await page.locator('#source').press('End');await page.keyboard.press('ArrowLeft');await page.keyboard.press('Space');assert.equal(await page.locator('#source').inputValue(),'甲乙丙 丁');
      await page.locator('#source').fill('甲乙丙丁');
      const titleBox=await page.locator('#title').boundingBox(),splitBox=await page.locator('#splitTrigger').boundingBox();
      assert.ok(Math.abs(titleBox.width-splitBox.width)<2&&Math.abs(titleBox.height-splitBox.height)<2);
      await page.locator('#splitTrigger').click();await page.locator('#splitDialog').waitFor();
      assert.equal(await page.locator('#splitOptions button').count(),7);
      const splitBefore=await page.evaluate(()=>localStorage.getItem('recite-library-v2'));
      await page.locator('#splitOptions button').filter({hasText:'手动分段'}).click();
      assert.equal(await page.locator('#splitOptions button[aria-pressed=true]').textContent(),'手动分段');
      assert.equal(await page.locator('#split').inputValue(),'800');
      assert.equal(await page.evaluate(()=>localStorage.getItem('recite-library-v2')),splitBefore);
      await page.locator('#splitCancel').click();assert.equal(await page.locator('#split').inputValue(),'800');
      assert.equal(await page.locator('#source').inputValue(),'甲乙丙丁');
      await page.locator('#splitTrigger').click();
      await page.locator('#splitOptions button').filter({hasText:'手动分段'}).click();
      assert.equal(await page.locator('#split').inputValue(),'800');
      await page.locator('#splitOK').click();
      assert.equal(await page.locator('#split').inputValue(),'manual');
      await page.locator('#source').evaluate(el=>el.setSelectionRange(2,2));
      await page.locator('#insertBreak').click();
      assert.equal(await page.locator('#source').inputValue(),'甲乙\n〔分节〕\n丙丁');
      await page.locator('#start').click();await page.locator('#practice').waitFor();
      assert.equal(await page.locator('#navChapterCount').textContent(),'· 1/2节');
      // Stable fixture seed ensures a masked token is available in the two-character section.
      await page.evaluate(()=>{const data=JSON.parse(localStorage.getItem('recite-library-v2'));data.docs.find(d=>d.id===data.selected).chapters[0].seed=123;localStorage.setItem('recite-library-v2',JSON.stringify(data))});
      await page.reload();
      await page.locator('#steps button').filter({hasText:'三张'}).click();
      const token=page.locator('#reading .mask-token').first();
      await token.waitFor();
      assert.equal(await token.getAttribute('aria-pressed'),'false');
      const original=await page.evaluate(()=>localStorage.getItem('recite-library-v2'));
      const count=await page.locator('#reading .hidden-char').count();
      const box=await token.boundingBox();
      await token.click();assert.equal(await token.getAttribute('aria-pressed'),'true');
      assert.equal(await page.locator('#reading .hidden-char').count(),count-1);
      assert.deepEqual(await token.boundingBox(),box);
      await token.click();assert.equal(await token.getAttribute('aria-pressed'),'false');
      assert.equal(await page.locator('#reading .hidden-char').count(),count);
      assert.equal(await page.evaluate(()=>localStorage.getItem('recite-library-v2')),original);
      await token.focus();await page.keyboard.press('Enter');assert.equal(await token.getAttribute('aria-pressed'),'true');
      await page.locator('#peek').click();assert.equal(await page.locator('#reading .mask-token').count(),0);
      await page.locator('#peek').click();assert.equal(await token.getAttribute('aria-pressed'),'true');
      await token.focus();await page.keyboard.press(mobile?'Space':'Enter');assert.equal(await token.getAttribute('aria-pressed'),'false');
      await token.click();
      await page.locator('#steps button').filter({hasText:'朗读'}).click();
      await page.locator('#steps button').filter({hasText:'三张'}).click();
      assert.equal(await token.getAttribute('aria-pressed'),'false');
      if(!mobile){
        assert.equal(await page.evaluate(()=>matchMedia('(any-pointer: fine) and (any-hover: hover)').matches),true);
        await page.keyboard.press('ArrowLeft');assert.equal(await page.locator('#position').textContent(),'7/9');
        await page.keyboard.press('ArrowRight');assert.equal(await page.locator('#position').textContent(),'8/9');
        await token.click();
        await page.keyboard.press('Space');assert.equal(await page.locator('#peek').getAttribute('aria-pressed'),'true');
        await page.keyboard.press('Space');assert.equal(await page.locator('#peek').getAttribute('aria-pressed'),'false');
        assert.equal(await token.getAttribute('aria-pressed'),'true');
        await page.keyboard.press('ArrowUp');assert.equal(await page.locator('#navChapterCount').textContent(),'· 1/2节');
        await page.keyboard.press('ArrowDown');assert.equal(await page.locator('#navChapterCount').textContent(),'· 2/2节');
        assert.equal(await page.locator('#position').textContent(),'1/9');
        await page.keyboard.press('ArrowDown');assert.equal(await page.locator('#navChapterCount').textContent(),'· 2/2节');
        await page.keyboard.press('ArrowLeft');assert.equal(await page.locator('#position').textContent(),'1/9');
        await page.keyboard.press('ArrowUp');assert.equal(await page.locator('#navChapterCount').textContent(),'· 1/2节');
        assert.equal(await page.locator('#position').textContent(),'8/9');
        await page.locator('#shuffle').click();await page.locator('#appDialog').waitFor();
        await page.keyboard.press('ArrowRight');assert.equal(await page.locator('#position').textContent(),'8/9');
        await page.locator('#dialogCancel').click();
        await page.keyboard.press('ArrowRight');assert.equal(await page.locator('#position').textContent(),'9/9');
        await page.keyboard.press('ArrowRight');await page.locator('#appDialog').waitFor();
        assert.equal(await page.locator('#completionToggle').getAttribute('aria-pressed'),'true');
        await page.locator('#dialogCancel').click();await page.locator('#completionToggle').click();
      }
      await page.locator('#completionToggle').click();await page.reload();
      assert.equal(await page.locator('#completionToggle').getAttribute('aria-pressed'),'true');
      await page.locator('#completionToggle').click();assert.equal(await page.locator('#completionToggle').getAttribute('aria-pressed'),'false');
      // Section edits are staged until Save and do not change other chapters.
      const beforeEdit=await page.evaluate(()=>JSON.parse(localStorage.getItem('recite-library-v2')).docs.find(d=>d.title==='PWA 测试'));
      await page.locator('#editSection').click();await page.locator('#sectionEditDialog').waitFor();
      assert.equal(await page.locator('#sectionEditSource').inputValue(),'甲乙');
      await page.locator('#sectionEditSource').fill('放弃修改');
      await page.locator('#sectionEditCancel').click();
      assert.deepEqual(await page.evaluate(()=>JSON.parse(localStorage.getItem('recite-library-v2')).docs.find(d=>d.title==='PWA 测试')),beforeEdit);
      await page.locator('#editSection').click();await page.locator('#sectionEditSource').fill('   ');
      assert.equal(await page.locator('#sectionEditOK').isDisabled(),true);
      await page.locator('#sectionEditSource').fill('甲乙修订');
      await page.locator('#sectionEditSource').press('End');await page.keyboard.press('ArrowLeft');await page.keyboard.press('Space');
      assert.equal(await page.locator('#sectionEditSource').inputValue(),'甲乙修 订');
      assert.equal(await page.locator('#position').textContent(),(beforeEdit.chapters[0].step+1)+'/9');
      await page.locator('#sectionEditSource').fill('甲乙修订');
      await page.locator('#sectionEditOK').click();await page.locator('#sectionEditDialog').waitFor({state:'hidden'});
      const afterEdit=await page.evaluate(()=>JSON.parse(localStorage.getItem('recite-library-v2')).docs.find(d=>d.title==='PWA 测试'));
      assert.equal(afterEdit.text,'甲乙修订\n〔分节〕\n丙丁');
      assert.deepEqual(afterEdit.chapters,[{...beforeEdit.chapters[0],text:'甲乙修订'},beforeEdit.chapters[1]]);
      await page.reload();assert.equal(await page.locator('#position').textContent(),(beforeEdit.chapters[0].step+1)+'/9');
      await page.locator('#editSection').click();assert.equal(await page.locator('#sectionEditSource').inputValue(),'甲乙修订');
      await page.keyboard.press('Escape');await page.locator('#sectionEditDialog').waitFor({state:'hidden'});
      await page.locator('#back').click();await page.locator('#chapters').waitFor();
      await page.locator('#edit').click();assert.equal(await page.locator('#source').inputValue(),'甲乙修订\n〔分节〕\n丙丁');
      await page.locator('#back').click();await page.locator('#chapters').waitFor();
      assert.equal(await page.locator('#chapterInfo').textContent(),'0/2 节完成');

      // The existing text is moved into a nested folder without modifying its progress.
      const beforeMove=await page.evaluate(()=>JSON.parse(localStorage.getItem('recite-library-v2')).docs.find(d=>d.title==='PWA 测试'));
      await page.locator('#back').click();await page.locator('#library').waitFor();
      const makeFolder=async name=>{await page.locator('#newFolder').click();await page.locator('#folderDialogBody input').fill(name);await page.locator('#folderOK').click();await page.locator('#folderDialog').waitFor({state:'hidden'})};
      const openRow=async name=>{await page.locator('#docList .list-row').filter({hasText:name}).click()};
      const choice=async name=>{await page.locator('#folderDialogBody button').filter({hasText:name}).click()};
      await makeFolder('学习');await openRow('学习');await makeFolder('生物');await openRow('生物');await makeFolder('细胞');
      await page.locator('#back').click();await page.locator('#back').click();
      await openRow('PWA 测试');await page.locator('#moveDoc').click();
      await choice('学习');await choice('生物');await choice('细胞');
      assert.equal(await page.locator('#folderOK').isVisible(),true);
      assert.deepEqual(await page.evaluate(()=>JSON.parse(localStorage.getItem('recite-library-v2')).docs.find(d=>d.title==='PWA 测试')),beforeMove);
      await page.locator('#folderCancel').click();
      await page.locator('#moveDoc').click();await choice('学习');await choice('生物');await choice('细胞');
      await page.locator('#folderOK').click();
      const moved=await page.evaluate(()=>JSON.parse(localStorage.getItem('recite-library-v2')));
      const leaf=moved.folders.find(f=>f.name==='细胞'),movedDoc=moved.docs.find(d=>d.id===beforeMove.id);
      assert.equal(movedDoc.folderId,leaf.id);assert.deepEqual(movedDoc.chapters,beforeMove.chapters);
      await page.locator('#back').click();assert.equal(await page.locator('#docList .list-row').filter({hasText:'PWA 测试'}).count(),0);
      await openRow('学习');await openRow('生物');await openRow('细胞');await page.reload();
      assert.equal(await page.locator('#navDocTitle').textContent(),'细胞');
      await openRow('PWA 测试');await page.locator('#chapterList .list-row').first().click();
      assert.equal(await page.locator('#position').textContent(),(beforeMove.chapters[0].step+1)+'/9');
      await page.locator('#back').click();await page.locator('#back').click();
      await page.locator('#folderMenu').click();assert.equal(await page.locator('#folderOK').isDisabled(),true);
      await choice('删除文件夹');assert.equal(await page.locator('#folderDialogBody button[aria-pressed=true]').textContent(),'删除文件夹');
      assert.equal(await page.locator('#appDialog').isVisible(),false);
      await page.locator('#folderCancel').click();assert.equal(await page.locator('#navDocTitle').textContent(),'细胞');
      await page.locator('#folderMenu').click();await choice('重命名');await page.locator('#folderOK').click();
      await page.locator('#folderDialogBody input').fill('细胞学');await page.locator('#folderOK').click();
      assert.equal(await page.locator('#navDocTitle').textContent(),'细胞学');
      await page.locator('#folderMenu').click();await choice('删除文件夹');await page.locator('#folderOK').click();await page.locator('#appDialog').waitFor();await page.locator('#dialogOK').click();
      await page.waitForFunction(()=>document.getElementById('navDocTitle').textContent==='生物');
      assert.equal(await page.locator('#docList .list-row').filter({hasText:'PWA 测试'}).count(),1);
      const promoted=await page.evaluate(()=>JSON.parse(localStorage.getItem('recite-library-v2')));
      assert.equal(promoted.docs.find(d=>d.id===beforeMove.id).folderId,promoted.folders.find(f=>f.name==='生物').id);
      assert.deepEqual(promoted.docs.find(d=>d.id===beforeMove.id).chapters,beforeMove.chapters);
      await page.locator('#file').setInputFiles({name:'folders.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(moved))});
      await page.waitForFunction(()=>document.getElementById('status').textContent==='导入完成');
      const restored=await page.evaluate(()=>JSON.parse(localStorage.getItem('recite-library-v2')));
      const restoredDoc=restored.docs.find(d=>d.title==='PWA 测试'&&d.id!==beforeMove.id);
      const restoredLeaf=restored.folders.find(f=>f.id===restoredDoc.folderId);
      assert.equal(restoredLeaf.name,'细胞');assert.notEqual(restoredLeaf.id,leaf.id);assert.deepEqual(restoredDoc.chapters,beforeMove.chapters);
      // A longer edit in automatic mode freezes the original chapter boundaries.
      const first='甲'.repeat(400),second='乙'.repeat(60);
      const autoDoc={id:'fixture-auto',title:'自动拆分编辑测试',text:first+second,split:'400',chapters:[{text:first,step:3,done:true,seed:123},{text:second,step:5,done:false,seed:456}],last:0};
      await page.locator('#file').setInputFiles({name:'auto.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify({docs:[autoDoc]}))});
      await openRow(autoDoc.title);await page.locator('#chapterList .list-row').first().click();
      await page.locator('#editSection').click();await page.locator('#sectionEditSource').fill('新'+first);await page.locator('#sectionEditOK').click();
      await page.locator('#sectionEditDialog').waitFor({state:'hidden'});
      const autoEdited=await page.evaluate(()=>JSON.parse(localStorage.getItem('recite-library-v2')).docs.find(d=>d.title==='自动拆分编辑测试'));
      assert.equal(autoEdited.split,'manual');assert.equal(autoEdited.text,'新'+first+'\n〔分节〕\n'+second);
      assert.deepEqual(autoEdited.chapters,[{...autoDoc.chapters[0],text:'新'+first},autoDoc.chapters[1]]);
      await page.reload();assert.equal(await page.locator('#navChapterCount').textContent(),'· 1/2节');
      assert.equal(await page.locator('#position').textContent(),'4/9');
      assert.deepEqual(await page.evaluate(()=>JSON.parse(localStorage.getItem('recite-library-v2')).docs.find(d=>d.title==='自动拆分编辑测试').chapters),autoEdited.chapters);
      assert.deepEqual(await page.evaluate(()=>caches.keys()),[]);
      const blog=await context.newPage();await blog.goto(site);
      await blog.waitForFunction(()=>navigator.serviceWorker.controller?.scriptURL===location.origin+'/sw.js');
      assert.equal(await blog.locator('link[rel="manifest"]').getAttribute('href'),'/manifest.webmanifest');
      assert.equal(failures.length,0,failures[0]?.message);
      console.log('PASS '+(mobile?'mobile':'desktop')+' Recite PWA, isolated scope, theme, split chooser and completion');
    }finally{
      try{if(installed)await cdp.send('PWA.uninstall',{manifestId:appId});}finally{await context.close();current.sql.close();}
    }
  }
}finally{
  globalThis.fetch=nativeFetch;
  if(server)await new Promise(resolve=>server.close(resolve));
  await rm(folder,{recursive:true,force:true});
}

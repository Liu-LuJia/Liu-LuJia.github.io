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

const site='https://liu-lujia.github.io', git='https://github.com';
const hosts=[site,api,git].map(u=>new URL(u).hostname);
const mime={'.html':'text/html; charset=utf-8','.js':'text/javascript','.css':'text/css','.svg':'image/svg+xml','.webmanifest':'application/manifest+json','.png':'image/png','.json':'application/json'};
const folder=await mkdtemp(path.join(tmpdir(),'lujia-pwa-'));
const dist=path.resolve('dist');
let server,current,homeVersion=0;
const nativeFetch=globalThis.fetch;
try{
  // All three browser origins resolve to this temporary HTTPS server. No real login or repository writes.
  await writeFile(path.join(folder,'test.cnf'),'[req]\ndistinguished_name=dn\n[dn]\n');
  execFileSync('openssl',['req','-config','test.cnf','-x509','-newkey','rsa:2048','-nodes','-days','1','-subj','/CN=lujia-test','-addext','subjectAltName='+hosts.map(h=>'DNS:'+h).join(','),'-keyout','key.pem','-out','cert.pem'],{cwd:folder,stdio:'pipe'});
  const key=await readFile(path.join(folder,'key.pem')),cert=await readFile(path.join(folder,'cert.pem'));
  const pin=createHash('sha256').update(createPublicKey(cert).export({type:'spki',format:'der'})).digest('base64');
  globalThis.fetch=async(url,init)=>{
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
        const response=await worker.fetch(new Request(url,{method:req.method,headers:req.headers,body:chunks.length?Buffer.concat(chunks):undefined}),current.env);
        assert.equal(response.headers.get('Cache-Control'),'no-store');
        const headers=Object.fromEntries(response.headers);
        headers['set-cookie']=response.headers.getSetCookie();
        res.writeHead(response.status,headers).end(Buffer.from(await response.arrayBuffer()));return;
      }
      const file=path.resolve(dist,'.'+decodeURIComponent(url.pathname)+(url.pathname.endsWith('/')?'index.html':''));
      if(!file.startsWith(dist+path.sep))throw Error('Invalid static path');
      let body;
      try{body=await readFile(file);}catch{res.writeHead(404).end();return;}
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
      let page=await context.newPage();
      cdp=await context.newCDPSession(page);
      await page.goto(site);await page.evaluate(()=>navigator.serviceWorker.ready.then(()=>true));
      await page.waitForFunction(()=>!!navigator.serviceWorker.controller);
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
      const welcome=await page.locator('.welcome-panel').boundingBox(),posts=await page.locator('#home-posts').boundingBox();
      assert.ok(mobile?welcome.y+welcome.height<=posts.y+1:welcome.x>=posts.x+posts.width-1);
      const initialTheme=await page.locator('html').getAttribute('data-theme');
      await page.locator('#theme-toggle').click();
      const theme=await page.locator('html').getAttribute('data-theme');assert.notEqual(theme,initialTheme);
      await page.locator('header nav a[href="/archive/"]').click();
      await page.locator('.archive-group').waitFor();
      const firstPost=page.locator('.archive-group li a').first();
      const searchTerm=await firstPost.count()?(await firstPost.textContent()).trim().slice(0,12):'Markdown';
      if(await firstPost.count()){
        await page.locator('.archive-group li a').first().click();
        await page.locator('#article-back[data-ready]').waitFor();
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
      await page.locator('#sort-posts').click();assert.equal(await page.locator('#sort-posts').getAttribute('aria-pressed'),'true');
      await page.locator('[data-toggle-search]').click();await page.locator('#header-search-input').fill(searchTerm);
      await page.waitForFunction(()=>/找到|没有/.test(document.querySelector('.search-status').textContent));
      await page.locator('[data-clear-search]').click();
      homeVersion++;await page.reload();
      assert.equal(await page.locator('meta[name="test-version"]').getAttribute('content'),String(homeVersion));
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
      assert.equal(failures.length,0,failures[0]?.message);
      console.log('PASS '+(mobile?'mobile':'desktop')+' PWA installability, standalone media, fresh content, OAuth, draft, publish and return');
    }finally{
      try{if(installed)await cdp.send('PWA.uninstall',{manifestId:site+'/'});}
      finally{await context.close();current.sql.close();}
    }
  }
}finally{
  globalThis.fetch=nativeFetch;
  if(server)await new Promise(resolve=>server.close(resolve));
  await rm(folder,{recursive:true,force:true});
}

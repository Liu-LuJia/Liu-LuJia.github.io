import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
import {fixture,origin} from '../tests/helpers/editor-fixture.mjs';
import worker from '../public/downloads/blog-worker.mjs';

// Exercise the deployable bundle in an isolated browser context. All requests are intercepted.
const browser=await chromium.launch({executablePath:process.env.CHROME_PATH || (process.platform==='win32'?'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe':'/usr/bin/google-chrome'),headless:true});
try {
  for(const mobile of [false,true]){
    const f=fixture(), realFetch=globalThis.fetch;
    const context=await browser.newContext({viewport:mobile?{width:390,height:844}:{width:1440,height:900},
      isMobile:mobile,hasTouch:mobile,colorScheme:mobile?'dark':'light'});
    try {
      globalThis.fetch=f.upstream;
      await context.addCookies([{name:'__Host-blog-session',value:f.session.split('=')[1],url:origin,secure:true,httpOnly:true,sameSite:'Lax'}]);
      await context.route('**/*',async route=>{
        const req=route.request();
        if (new URL(req.url()).origin!==origin) return route.abort();
        const response=await worker.fetch(new Request(req.url(),{method:req.method(),headers:await req.allHeaders(),body:req.postData()??undefined}),f.env);
        return route.fulfill({status:response.status,headers:Object.fromEntries(response.headers),body:await response.text()});
      });
      const page=await context.newPage();
      const errors=[];page.on('pageerror',e=>errors.push(e.message));
      await page.goto(origin+'/v2/author');
      await page.locator('#new').click({timeout:10000});
      await page.locator('#slug').fill('browser-note');
      await page.locator('#title').fill('浏览器测试');
      await page.locator('#description').fill('预览检查');
      await page.locator('#body').fill('## 公式\n\n$x^2$\n\n```js\nconst x=1;\n```\n\n![图](https://example.org/p.png)');
      await page.getByRole('button',{name:'粗体',exact:true}).click();
      if(mobile){
        assert.ok(!(await page.locator('#preview').isVisible()));
        await page.locator('#preview-tab').click();
        assert.ok(!(await page.locator('#body').isVisible()));
      }
      await page.locator('#preview math').waitFor();
      assert.ok(await page.locator('#preview pre code').count());
      assert.equal(await page.locator('#preview img').getAttribute('src'),'https://example.org/p.png');
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
      if(mobile)await page.locator('#edit-tab').click();
      await page.waitForFunction(()=>document.getElementById('save-state').textContent.includes('已自动保存'));
      assert.equal(f.writes.length,0);
      await page.locator('#back').click();await page.getByRole('button',{name:'浏览器测试'}).click();
      assert.equal(await page.locator('#title').inputValue(),'浏览器测试');
      page.once('dialog',d=>d.dismiss());await page.locator('#publish').click();
      assert.equal(f.writes.length,0);
      page.once('dialog',d=>d.accept());await page.locator('#publish').click();
      await page.locator('#posts button').click();await page.locator('#title').fill('更新');
      page.once('dialog',d=>d.accept());await page.locator('#publish').click();
      await page.locator('#posts button').click();
      assert.equal(await page.locator('#title').inputValue(),'更新');
      page.once('dialog',d=>d.accept());await page.locator('#delete').click();
      await page.waitForFunction(()=>document.getElementById('posts').textContent==='暂无');
      assert.deepEqual(f.writes.map(w=>w.method),['PUT','PUT','DELETE']);assert.deepEqual(errors,[]);
      console.log('PASS '+(mobile?'390px mobile touch, dark':'1440px desktop, light')+': preview, toolbar, private autosave, reload, publish, edit and delete');
    }finally{globalThis.fetch=realFetch;await context.close();f.sql.close();}
  }
}finally{await browser.close();}

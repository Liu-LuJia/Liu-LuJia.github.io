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
      const publicRows=Array.from({length:10},(_,i)=>({slug:'public-'+i,title:'文章 <b>$&</b> '+i,date:'2020-01-01',count:1234}));
      globalThis.fetch=async(url,init)=>url===f.env.BLOG_URL+'/post-list.json'?Response.json(publicRows):f.upstream(url,init);
      await context.addCookies([{name:'__Host-blog-session',value:f.session.split('=')[1],url:origin,secure:true,httpOnly:true,sameSite:'Lax'}]);
      await context.route('**/*',async route=>{
        const req=route.request();
        if (new URL(req.url()).origin!==origin) return route.abort();
        const response=await worker.fetch(new Request(req.url(),{method:req.method(),headers:await req.allHeaders(),body:req.postDataBuffer()??undefined}),f.env);
        return route.fulfill({status:response.status,headers:Object.fromEntries(response.headers),body:Buffer.from(await response.arrayBuffer())});
      });
      const page=await context.newPage();
      const errors=[];page.on('pageerror',e=>errors.push(e.message));
      const day=new Date(Date.now()+28800000).toISOString().slice(0,10);
      const earlier=new Date(Date.now()+28800000-40*86400000).toISOString().slice(0,10);
      f.sql.prepare("INSERT INTO stats_counts VALUES(?,'pv','',4),(?,'pv','',7),(?,'country','SG',7)").run(earlier,day,day);
      f.sql.prepare("INSERT INTO stats_days VALUES(?,'test')").run(day);
      f.sql.exec("INSERT INTO stats_unique VALUES('test')");
      await page.goto(origin+'/v2/author');
      await page.getByText('今日访客 1　浏览量 7').waitFor({timeout:5000});
      await page.locator('#visit-summary').click();
      await page.locator('#trend polyline').first().waitFor({state:'attached',timeout:5000});
      assert.equal(await page.locator('#today-uv').textContent(),'1');
      assert.equal(await page.locator('#all-pv').textContent(),'11');
      assert.equal(await page.locator('#posts-rank li').textContent(),'暂无文章浏览记录');
      assert.ok(await page.locator('.stats-grid').evaluate(grid=>{
        const left=node=>{
          const range=document.createRange();
          range.selectNodeContents(node.firstChild);
          return range.getBoundingClientRect().left;
        };
        return [...grid.querySelectorAll('section')].every(card=>
          left(card.querySelector('h2'))===left(card.querySelector('li span')||card.querySelector('li')));
      }));
      await page.locator('[data-days="90"]').click();
      await page.waitForFunction(()=>document.querySelector('#cursor').max==='40');
      await page.locator('#custom').click();
      await page.locator('#start').fill(day);
      await page.locator('#end').fill(day);
      await page.locator('#dates button').click();
      await page.locator('#report').waitFor();
      assert.equal(await page.locator('#cursor').isVisible(),false);
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
      await page.locator('#switch').click();await page.evaluate(()=>localStorage.removeItem('editor-theme'));
      await page.locator('header a[href="/v2/author"]').click();
      assert.equal(await page.getByRole('link',{name:'返回博客'}).getAttribute('href'),'https://liulujia.com/');
      const theme=()=>page.evaluate(()=>getComputedStyle(document.documentElement).colorScheme);
      assert.equal(await theme(),mobile?'dark':'light');
      // GitHub can be slow even when the author session and D1 are ready.
      const postsRoute='**/v2/editor/posts?offset=0';
      const gate=Promise.withResolvers();
      await page.route(postsRoute,async route=>{await gate.promise;await route.fallback();});
      let postReads=0;
      page.on('request',req=>{if(req.url()===origin+'/v2/editor/posts?offset=0')postReads++;});
      await page.locator('#theme').click();await page.reload();
      assert.equal(await theme(),mobile?'light':'dark');
      await page.locator('#theme').click();
      assert.equal(await page.locator('.list-heading:has(#new) h2').textContent(),'仓库文章');
      try {
        assert.equal(await page.locator('#posts .open-item').count(),publicRows.length);
        assert.equal(await page.locator('#posts .square, #posts b').count(),0);
        assert.match(await page.locator('#posts .open-item').first().textContent(),/文章 <b>\$&<\/b> 0.*2020-01-01.*1,234 字/);
        await page.locator('#new').click({timeout:5000});
        assert.ok(await page.locator('#workspace').isVisible());
      } finally {gate.resolve();}
      await page.waitForFunction(()=>document.querySelector('#posts').textContent==='暂无');
      await page.unroute(postsRoute);
      assert.ok(await page.locator('#save').isDisabled());
      assert.ok(await page.locator('#publish').isDisabled());
      await page.locator('#slug').fill('browser-note');
      await page.locator('#date').fill('2020-01-01');
      // Retry a failed manual save without losing the text or making a repository write.
      await page.route('**/v2/editor/save/browser-note',route=>route.fulfill({status:413,contentType:'application/json',body:'{"error":"too_large"}'}));
      await page.locator('#title').fill('浏览器测试');
      await page.locator('#save').click();
      await page.waitForFunction(()=>document.getElementById('save-state').textContent.includes('草稿保存失败'));
      assert.equal(await page.locator('#title').inputValue(),'浏览器测试');
      await page.locator('#back').click();
      await page.waitForFunction(()=>!document.getElementById('back').disabled);
      assert.ok(await page.locator('#workspace').isVisible(),'failed save must keep the editor open');
      await page.unroute('**/v2/editor/save/browser-note');
      await page.route('**/v2/editor/save/browser-note',route=>route.fulfill({status:401,json:{error:'unauthorized'}}));
      await page.locator('#save').click();
      await page.locator('#reauth a').waitFor();
      assert.equal(await page.locator('#title').inputValue(),'浏览器测试');
      await page.unroute('**/v2/editor/save/browser-note');
      await page.locator('#description').fill('预览检查');
      const markdown='## 公式\n\n$x^2$\n\n```js\nconst x=1;\n```\n\n![图](https://example.org/p.png)\n\n'+'中文长文'.repeat(18000);
      await page.locator('#body').fill(markdown);
      await page.getByRole('button',{name:'粗体',exact:true}).click();
      const formatted=await page.locator('#body').inputValue();
      await page.locator('#undo').click();assert.equal(await page.locator('#body').inputValue(),markdown);
      await page.locator('#redo').click();assert.equal(await page.locator('#body').inputValue(),formatted);
      if(mobile){
        assert.ok(await page.locator('#toolbar').evaluate(e=>e.scrollWidth>e.clientWidth && new Set([...e.children].filter(b=>!b.hidden).map(b=>b.offsetTop)).size===1));
        const footer=page.locator('#workspace footer');
        const footerY=(await footer.boundingBox()).y;
        await page.evaluate(()=>scrollTo(0,document.body.scrollHeight));
        assert.equal((await footer.boundingBox()).y,footerY);
        assert.ok(!(await page.locator('#preview').isVisible()));
        await page.locator('#preview-tab').click();
        assert.ok(!(await page.locator('#body').isVisible()));
      }
      await page.locator('#preview math').waitFor();
      assert.equal(await page.locator('#preview-title').textContent(),'浏览器测试');
      assert.match(await page.locator('#preview-meta').textContent(),/\d{4}-\d\d-\d\d · [\d,]+ 字/);
      assert.ok(await page.locator('#preview pre code').count());
      assert.equal(await page.locator('#preview img').getAttribute('src'),'https://example.org/p.png');
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
      if(mobile)await page.locator('#edit-tab').click();
      await page.waitForFunction(()=>document.getElementById('save-state').textContent.includes('草稿已保存'));
      assert.ok(await page.locator('#save').isDisabled());assert.ok(await page.locator('#publish').isEnabled());
      assert.equal(f.writes.length,0);
      const beforeReturn=postReads;
      await page.locator('#back').click();await page.locator('#drafts .open-item').click();
      assert.equal(postReads,beforeReturn,'return from a recent draft save must not refetch GitHub');
      assert.equal(await page.locator('#title').inputValue(),'浏览器测试');
      page.once('dialog',d=>d.dismiss());await page.locator('#publish').click();
      assert.equal(f.writes.length,0);
      page.once('dialog',d=>d.accept());await page.locator('#publish').click();
      await page.waitForFunction(()=>document.getElementById('save-state').textContent.includes('文章已提交到仓库'));
      assert.ok(await page.locator('#publish').isDisabled());assert.ok(await page.locator('#save').isDisabled());
      await page.locator('#description').fill('');
      page.once('dialog',d=>d.accept());await page.locator('#publish').click();
      await page.waitForFunction(()=>document.getElementById('save-state').textContent.includes('发布失败'));
      await page.locator('#description').fill('新摘要');await page.locator('#title').fill('更新');
      page.once('dialog',d=>d.accept());await page.locator('#publish').click();
      await page.waitForFunction(()=>document.getElementById('save-state').textContent.includes('文章已提交到仓库'));
      await page.locator('#back').click();
      assert.match(await page.locator('#posts .open-item').textContent(),/更新.*字/);
      assert.equal(await page.locator('#manage-tools button').count(),1);
      const extra=Array.from({length:32},(_,i)=>'scroll-'+i);
      for(const id of extra)f.put(id,'---\ntitle: Test\ncategory: '+id+'\ndate: 2020-01-01\ntags: []\n---\nText');
      await page.route(postsRoute,route=>route.fulfill({status:503,json:{error:'repository_unavailable'}}),{times:1});
      await page.goto(origin+'/v2/author');
      await page.locator('#posts [data-list-error]').waitFor({timeout:5000});
      assert.equal(await page.locator('#posts [data-public-post]').count(),publicRows.length);
      await page.locator('#more-posts').click();
      await page.waitForFunction(()=>document.querySelectorAll('#posts .square').length===33,null,{timeout:5000});
      assert.equal(await page.locator('#posts .open-item').count(),33);
      assert.ok(await page.locator('#more-posts').isHidden());
      await page.locator('#manage-open').click();
      const arrow=page.locator('#chip-arrow');
      await arrow.waitFor({timeout:5000});
      if(!mobile){
        await page.locator('#chips').hover();
        await page.mouse.wheel(0,180);
        await page.waitForFunction(()=>document.querySelector('#chips').scrollLeft>0);
      }
      await page.locator('#chips').evaluate(n=>n.scrollLeft=n.scrollWidth-40-n.clientWidth);
      await arrow.click();
      await page.waitForFunction(()=>document.querySelector('#chip-arrow').title==='向左滚动',null,{timeout:3000});
      await arrow.click();
      await page.waitForFunction(()=>{const n=document.querySelector('#chips');return n.scrollLeft<n.scrollWidth-n.clientWidth-50;});
      await page.locator('#chips button').filter({hasNotText:'scroll-'}).last().click();
      await page.locator('#tax-edit').click();
      assert.ok(await page.locator('#tax-new').isVisible());
      await page.locator('#tax-edit').click();
      for(const id of extra)f.files.delete(id);
      await page.locator('#manage-close').click();
      await page.locator('#manage-open').click();
      await page.locator('#chips button').last().click();
      assert.ok(await arrow.isHidden());
      await page.locator('#order').selectOption('modified');
      await page.locator('#toggle-multi').click();
      await page.locator('#select-all').click();
      assert.equal(await page.locator('#results input:checked').count(),1);
      await page.locator('#select-all').click();
      assert.equal(await page.locator('#results input:checked').count(),0);
      await page.locator('#select-all').click();
      await page.locator('#do-tag-add').click();
      await page.locator('#batch-value').fill('新增标签');
      await page.locator('#batch-apply').click();
      await page.locator('#impact:modal').waitFor();
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
      await page.locator('#impact-confirm').click();
      await page.locator('#manage-open').click();
      await page.locator('#axis').selectOption('tags');
      await page.locator('#chips button').filter({hasText:'新增标签'}).click({timeout:5000});
      assert.equal(await page.locator('#results li').count(),1);
      await page.locator('#manage-close').click();
      await page.locator('#posts .open-item').click();
      await page.locator('#workspace').waitFor({state:'visible',timeout:5000});
      assert.equal(await page.locator('#title').inputValue(),'更新');
      await page.locator('#back').click();
      page.once('dialog',d=>d.dismiss());await page.getByRole('button',{name:/删除仓库文章：更新/}).click();
      assert.equal(f.files.has('browser-note'),true);
      page.once('dialog',d=>d.accept());await page.getByRole('button',{name:/删除仓库文章：更新/}).click();
      await page.waitForFunction(()=>document.getElementById('posts').textContent==='暂无');
      assert.deepEqual(f.writes.map(w=>w.method),['PUT','PUT','DELETE']);assert.deepEqual(errors,[]);
      await page.locator('#about').click();
      assert.equal(await page.locator('#delete').isVisible(),false);
      assert.equal(await page.locator('#date').isVisible(),false);
      const titleFillsRow=()=>page.locator('#title').evaluate(input=>Math.abs(input.getBoundingClientRect().width-input.closest('.meta').getBoundingClientRect().width)<2);
      assert.ok(await titleFillsRow());
      await page.locator('#title').fill('关于这个站点');
      await page.locator('#body').fill('## 联系方式\n\n新的关于页。');
      await page.locator('#back').click();await page.locator('#about').click();
      assert.equal(await page.locator('#title').inputValue(),'关于这个站点');
      page.once('dialog',d=>d.accept());await page.locator('#publish').click();
      await page.waitForFunction(()=>document.getElementById('save-state').textContent.includes('页面已提交到仓库'));
      const back=await page.locator('#back').boundingBox(), state=await page.locator('#save-state').boundingBox();
      assert.ok(state.x>=back.x+back.width && state.y<back.y+back.height && back.y<state.y+state.height);
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
      assert.deepEqual(f.writes.at(-1),{method:'PUT',id:'@about'});
      await page.locator('#back').click();await page.locator('#welcome').click();
      assert.ok(await titleFillsRow());
      await page.locator('#body').fill('新的欢迎指引');
      const backArrow=page.getByRole('button',{name:'返回文章列表',exact:true});
      assert.equal(await backArrow.textContent(),'');
      await page.getByRole('button',{name:'＋ 新增格子'}).click();
      await page.keyboard.insertText('常用入口');
      await page.getByRole('button',{name:'＋ 新增格子'}).click();
      if(mobile)await page.locator('#preview-tab').click();
      await page.waitForFunction(()=>document.querySelectorAll('#preview > hr').length===2);
      assert.equal(await page.locator('#preview h2').first().textContent(),'常用入口');
      await page.locator('#back').click();
      page.once('dialog',d=>d.accept());await page.getByRole('button',{name:/发布草稿：欢迎来访/}).click();
      await page.waitForFunction(()=>document.getElementById('drafts').textContent==='暂无');
      assert.deepEqual(f.writes.at(-1),{method:'PUT',id:'@welcome'});
      await page.locator('#new').click();await page.locator('#title').fill('仅用来删除的草稿');
      await page.locator('#body').fill('第一行\n第二行');
      await page.waitForFunction(()=>document.querySelector('#save-state').textContent.includes('草稿已保存'));
      await page.locator('#slug').fill('renamed-note');
      await page.waitForFunction(()=>document.querySelector('#save-state').textContent.includes('草稿已保存'));
      if(mobile)await page.locator('#preview-tab').click();
      await page.locator('#preview p br').waitFor({state:'attached'});
      if(mobile)await page.locator('#edit-tab').click();
      await page.locator('#body').fill('前后');
      await page.locator('#body').evaluate(input=>input.setSelectionRange(1,1));
      const attachments=page.getByRole('button',{name:'附件',exact:true});
      async function openAttachments(){
        if(mobile)await attachments.tap();
        else {await page.locator('#body').hover();await attachments.hover();}
        await page.locator('#media-menu[open]').waitFor();
        assert.equal(await page.locator('#album').isVisible(),mobile);
        assert.equal(await page.locator('#camera').isVisible(),mobile);
      }
      if(mobile){
        const area=page.locator('#editing-area'),tabs=page.locator('.mobile-tabs'),bar=page.locator('.input-pane>.bar');
        const footer=page.locator('#workspace footer');
        await page.evaluate(()=>{scrollTo(0,0);document.querySelector('#body').focus({preventScroll:true});});
        const initialTabs=await tabs.boundingBox(),initialBar=await bar.boundingBox();
        assert.ok(initialTabs.y>40 && initialBar.y>=initialTabs.y+initialTabs.height);
        assert.equal(await area.evaluate(el=>getComputedStyle(el).position),'static');
        // Model an Android keyboard that resizes the layout viewport.
        await page.setViewportSize({width:390,height:480});
        await page.locator('html.keyboard-open').waitFor();
        assert.equal(await area.evaluate(el=>getComputedStyle(el).position),'static');
        await page.evaluate(()=>scrollTo(0,document.querySelector('#editor-slot').offsetTop));
        await page.locator('html.editor-docked').waitFor();
        assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth && document.querySelector('#body').getBoundingClientRect().right<=innerWidth));
        assert.ok(Math.abs((await tabs.boundingBox()).y)<2);
        assert.ok(Math.abs((await bar.boundingBox()).y-(await tabs.boundingBox()).height)<3);
        let rect=await footer.boundingBox();
        assert.ok(Math.abs(rect.y+rect.height-480)<2);
        assert.equal(await page.evaluate(()=>getComputedStyle(document.documentElement).overflowY),'hidden');
        const bodyBox=await page.locator('#body').boundingBox();
        assert.ok(bodyBox.height>100 && bodyBox.y+bodyBox.height<=rect.y+1);
        await page.locator('#body').fill('长文\\n'.repeat(200));
        const position=await page.evaluate(()=>scrollY);
        await page.locator('#body').evaluate(el=>{el.scrollTop=100;});
        assert.ok(await page.locator('#body').evaluate(el=>el.scrollTop>0));
        assert.equal(await page.evaluate(()=>scrollY),position);
        await page.setViewportSize({width:390,height:844});
        await page.locator('html.keyboard-open').waitFor({state:'detached'});
        assert.equal(await area.evaluate(el=>getComputedStyle(el).position),'static');
        assert.ok(Math.abs((await tabs.boundingBox()).y-initialTabs.y)<2);
        await page.locator('#description').evaluate(el=>el.focus({preventScroll:true}));
        // A visual-only resize also lifts the footer while editing metadata.
        await page.evaluate(()=>{Object.defineProperty(visualViewport,'height',{value:460,configurable:true});visualViewport.dispatchEvent(new Event('resize'));});
        await page.locator('html.keyboard-open').waitFor();
        assert.equal(await area.evaluate(el=>getComputedStyle(el).position),'static');
        rect=await footer.boundingBox();
        assert.ok(Math.abs(rect.y+rect.height-460)<2);
        await page.evaluate(()=>{delete visualViewport.height;visualViewport.dispatchEvent(new Event('resize'));});
        await page.locator('html.keyboard-open').waitFor({state:'detached'});
        await page.locator('#body').fill('前后');
        await page.locator('#body').evaluate(input=>input.setSelectionRange(1,1));
      }
      await openAttachments();
      const png='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aWZkAAAAASUVORK5CYII=';
      if(mobile){
        assert.equal(await page.locator('#camera-picker').getAttribute('capture'),'environment');
        const chosen=page.waitForEvent('filechooser');await page.locator('#album').tap();
        await (await chosen).setFiles({name:'photo.png',mimeType:'image/png',buffer:Buffer.from(png,'base64')});
      }else{
        await page.keyboard.press('Escape');
        await page.locator('#body').evaluate((input,png)=>{
          const dt=new DataTransfer();
          dt.items.add(new File([Uint8Array.from(atob(png),c=>c.charCodeAt(0))],'photo.png',{type:'image/png'}));
          input.dispatchEvent(new ClipboardEvent('paste',{clipboardData:dt,bubbles:true,cancelable:true}));
        },png);
      }
      await page.waitForFunction(()=>document.querySelector('#media-status').textContent.includes('已插入'));
      assert.match(await page.locator('#body').inputValue(),/^前!\[photo\.png\].+后$/);
      if(mobile)await page.locator('#preview-tab').click();
      await page.waitForFunction(()=>document.querySelector('#preview img')?.naturalWidth===1);
      assert.match(await page.locator('#preview img').getAttribute('src'),/\/v2\/editor\/media\/file\//);
      if(mobile)await page.locator('#edit-tab').click();
      else{
        await page.locator('#body').evaluate(input=>{
          const dt=new DataTransfer();dt.items.add(new File(['%PDF-1.4\n%%EOF'],'file.pdf',{type:'application/pdf'}));
          input.dispatchEvent(new DragEvent('drop',{dataTransfer:dt,bubbles:true,cancelable:true}));
        });
        await page.waitForFunction(()=>document.querySelector('#body').value.includes('[file.pdf]'));
      }
      if(!mobile){
        // A web editor can receive HTML-only images, file items without a FileList,
        // a private local path, or ordinary rich text from native applications.
        await page.locator('#body').evaluate((input,png)=>{
          const dt=new DataTransfer();
          dt.setData('text/html','<img src="data:image/png;base64,'+png+'">');
          input.dispatchEvent(new ClipboardEvent('paste',{clipboardData:dt,bubbles:true,cancelable:true}));
        },png);
        await page.waitForFunction(()=>document.querySelector('#body').value.includes('![图片.png]'));
        await page.locator('#body').evaluate((input,png)=>{
          const dt=new DataTransfer();
          dt.items.add(new File([Uint8Array.from(atob(png),c=>c.charCodeAt(0))],'chat-image',{type:'application/octet-stream'}));
          Object.defineProperty(dt,'files',{value:[]});
          input.dispatchEvent(new DragEvent('drop',{dataTransfer:dt,bubbles:true,cancelable:true}));
        },png);
        await page.waitForFunction(()=>document.querySelector('#body').value.includes('![chat-image]'));
        const previous=await page.locator('#body').inputValue();
        await page.locator('#body').evaluate(input=>{
          const dt=new DataTransfer();dt.setData('text/html','<img src="file:///chat-cache/original.jpg">');
          input.dispatchEvent(new DragEvent('drop',{dataTransfer:dt,bubbles:true,cancelable:true}));
        });
        await page.waitForFunction(()=>document.querySelector('#media-status').textContent.includes('原图'));
        assert.equal(await page.locator('#body').inputValue(),previous);
        assert.ok(await page.locator('#body').evaluate(input=>{
          const dt=new DataTransfer();dt.setData('text/plain','照常粘贴');dt.setData('text/html','<b>照常粘贴</b>');
          return input.dispatchEvent(new ClipboardEvent('paste',{clipboardData:dt,bubbles:true,cancelable:true}));
        }));
      }
      await openAttachments();
      await page.locator('#media-list').click();
      await page.locator('#media-library:modal').waitFor();
      await page.getByRole('link',{name:'photo.png'}).waitFor();
      await page.locator('#media-items li').filter({hasText:'photo.png'}).getByRole('button',{name:'删除'}).click();
      await page.waitForFunction(()=>document.querySelector('#library-status').textContent.includes('仍被引用'));
      const photo=page.locator('#media-items li').filter({hasText:'photo.png'});
      await photo.getByRole('button',{name:'引用'}).click();
      await page.waitForFunction(()=>document.querySelector('#library-status').textContent.includes('当前正文'));
      await photo.getByRole('button',{name:'插入'}).click();
      await page.locator('#media-library').waitFor({state:'hidden'});
      assert.equal((await page.locator('#body').inputValue()).split('![photo.png]').length,3);
      assert.deepEqual(errors,[]);
      await page.locator('#back').click();
      page.once('dialog',d=>d.accept());await page.getByRole('button',{name:/删除私有草稿：仅用来删除/}).click();
      await page.waitForFunction(()=>document.getElementById('drafts').textContent==='暂无');
      console.log('PASS '+(mobile?'390px mobile touch, dark':'1440px desktop, light')+': preview, toolbar, private autosave, reload, publish, edit and delete');
    }finally{globalThis.fetch=realFetch;await context.close();f.sql.close();}
  }
}finally{await browser.close();}

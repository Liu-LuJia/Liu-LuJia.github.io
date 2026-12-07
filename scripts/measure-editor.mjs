import { chromium } from 'playwright-core';
import { setTimeout as delay } from 'node:timers/promises';
import { fixture, article, origin } from '../tests/helpers/editor-fixture.mjs';
const {default:worker}=await import(process.env.PERF_WORKER || '../public/downloads/blog-worker.mjs');

const browser=await chromium.launch({executablePath:process.env.CHROME_PATH || (process.platform==='win32'?'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe':'/usr/bin/google-chrome')});
const nativeFetch=globalThis.fetch;
try {
  for(const mobile of [false,true]){
    const f=fixture(), ctx=await browser.newContext({viewport:mobile?{width:390,height:844}:{width:1440,height:900},isMobile:mobile,hasTouch:mobile});
    try{
      for(let i=0;i<6;i++){
        f.put('article-'+i,'---\ntitle: Example '+i+' '+mobile+'\ndate: 2020-01-01\ntags: []\n---\nhello');
        f.sql.prepare('INSERT INTO article_draft(owner,slug,data,revision,modified,base_sha) VALUES(?,?,?,?,?,?)').run(191879330,'draft-'+i,JSON.stringify(article),i+1,1000,null);
      }
      let sqlCalls=0,githubCalls=0,sqlMs=0,githubMs=0,saves=0;
      const db=f.env.AUTH_DB;
      f.env.AUTH_DB={...db,prepare(query){return {bind(...args){
        const statement=db.prepare(query).bind(...args);
        return Object.fromEntries(['all','run','first'].map(method=>[method,async()=>{
          const start=performance.now();sqlCalls++;await delay(8);
          try{return statement[method]();}finally{sqlMs+=performance.now()-start;}
        }]));
      }};}};
      globalThis.fetch=async(...args)=>{
        const start=performance.now();githubCalls++;await delay(45);
        try{return await f.upstream(...args);}finally{githubMs+=performance.now()-start;}
      };
      const timings={}, sizes={};
      await ctx.addCookies([{name:'__Host-blog-session',value:f.session.split('=')[1],url:origin}]);
      await ctx.route('**/*',async route=>{
        const req=route.request(),p=new URL(req.url()).pathname;
        if(!req.url().startsWith(origin+'/'))return route.abort();
        const start=performance.now();
        const res=await worker.fetch(new Request(req.url(),{method:req.method(),headers:await req.allHeaders(),body:req.postData()??undefined}),f.env);
        const body=await res.text();timings[p]=Math.round(performance.now()-start);sizes[p]=Buffer.byteLength(body);
        if(p.includes('/save/'))saves++;
        await route.fulfill({status:res.status,headers:Object.fromEntries(res.headers),body});
      });
      const page=await ctx.newPage(),cdp=await ctx.newCDPSession(page);
      await cdp.send('Emulation.setCPUThrottlingRate',{rate:mobile?4:1});
      const start=performance.now();
      await page.goto(origin+'/v2/author');
      await page.locator('#posts .open-item').last().waitFor();
      const list={ms:Math.round(performance.now()-start),sqlCalls,githubCalls,sqlMs:Math.round(sqlMs),githubMs:Math.round(githubMs),routes:{...timings},sizes:{...sizes}};
      await page.locator('#new').click();
      await page.locator('#title').fill('Timing');
      // Repeated rich Markdown exercises parsing, math layout, and large text input.
      const body=('## Section\n\n'+('测试正文'.repeat(14))+' **bold** and $x^2$.\n\n').repeat(420);
      await page.locator('#body').fill(body);
      if(mobile)await page.locator('#preview-tab').click();
      await page.locator('#preview math').first().waitFor();
      await page.waitForFunction(()=>document.querySelector('#save-state').textContent.includes('草稿已保存'));
      const mutations=await page.evaluate(async()=>{
        let count=0;
        const observer=new MutationObserver(list=>count+=list.length);
        observer.observe(document.querySelector('#preview'),{childList:true});
        document.querySelector('#title').value='Metadata';document.querySelector('#title').dispatchEvent(new Event('input'));
        await new Promise(r=>setTimeout(r,850));observer.disconnect();return count;
      });
      if(mobile)await page.locator('#edit-tab').click();
      await page.evaluate(()=>{
        const input=document.querySelector('#body'),mainTasks=[],latencies=[],handler=[];
        const obs=new PerformanceObserver(list=>mainTasks.push(...list.getEntries().map(e=>e.duration)));
        obs.observe({type:'longtask'});input.focus();input.setSelectionRange(input.value.length,input.value.length);
        input.addEventListener('input',()=>{
          const start=performance.now();
          queueMicrotask(()=>handler.push(performance.now()-start));
          requestAnimationFrame(()=>requestAnimationFrame(()=>latencies.push(performance.now()-start)));
        },true);
        window.typingResult=()=>{
        obs.disconnect();
        const p95=a=>Math.round(a.sort((a,b)=>a-b)[Math.floor(a.length*.95)]);
        return {inputP95:p95(latencies),handlerP95:p95(handler),longTasks:mainTasks.length,maxTask:Math.max(0,...mainTasks)};
        };
      });
      for(let i=0;i<12;i++){await page.keyboard.insertText('a');await delay(35);}
      await delay(1600);
      const measure=await page.evaluate(()=>window.typingResult());
      await page.waitForFunction(()=>document.querySelector('#save-state').textContent.includes('草稿已保存'));
      console.log(JSON.stringify({mobile,list,metadataPreviewMutations:mutations,measure,saves,bytes:Buffer.byteLength(body)}));
    }finally{await ctx.close();f.sql.close();}
  }
} finally {globalThis.fetch=nativeFetch;await browser.close();}

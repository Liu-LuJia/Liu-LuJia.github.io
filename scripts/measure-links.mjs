import { chromium } from 'playwright-core';
const site='https://liu-lujia.github.io/';
const exe=process.env.CHROME_PATH || (process.platform==='win32'?'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe':'/usr/bin/google-chrome');
const standalone=process.env.PERF_PWA==='1';
 for(const mobile of [false,true]){
  const ctx=await chromium.launchPersistentContext('',{executablePath:exe,headless:true,viewport:mobile?{width:390,height:844}:{width:1440,height:900},hasTouch:mobile,isMobile:mobile});
  let installSession;
  try{
   await ctx.addInitScript(()=>document.addEventListener('click',()=>{
     sessionStorage.setItem('benchmark-click',String(performance.timeOrigin+performance.now()));
   },true));
   let p=await ctx.newPage();await p.goto(site);await p.waitForFunction(()=>!!navigator.serviceWorker.controller);
   if(standalone){
     installSession=await ctx.newCDPSession(p);
     await installSession.send('PWA.install',{manifestId:site});
     await installSession.send('PWA.changeAppUserSettings',{manifestId:site,displayMode:'standalone'});
     [p]=await Promise.all([ctx.waitForEvent('page'),installSession.send('PWA.launch',{manifestId:site})]);
     await p.waitForFunction(()=>matchMedia('(display-mode: standalone)').matches);
   }
   const cdp=await ctx.newCDPSession(p);await cdp.send('Emulation.setCPUThrottlingRate',{rate:mobile?4:1});
   const values={};
   for(let round=0;round<3;round++){
    for(const [label,selector] of [['archive','header nav a[href="/archive/"]'],['article','.archive-group li a'],['return','#article-back'],['tags','header nav a[href="/tags/"]'],['home','header nav a[href="/"]']]){
     const link=p.locator(selector).first();
     // Desktop includes a deliberate pointer hover. A mobile tap has no hover lead time.
     if(!mobile){await link.hover();await p.waitForTimeout(450);}
     await Promise.all([p.waitForNavigation({waitUntil:'load'}),mobile?link.tap():link.click()]);
     const value=await p.evaluate(async()=>{
       await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
       return performance.timeOrigin+performance.now()-Number(sessionStorage.getItem('benchmark-click'));
     });
     (values[label]??=[]).push(Math.round(value));
    }
   }
   console.log(JSON.stringify({mobile,standalone,clickToFrameMs:Object.fromEntries(Object.entries(values).map(([k,a])=>[k,a.sort((a,b)=>a-b)[1]]))}));
  }finally{
    try{if(installSession)await installSession.send('PWA.uninstall',{manifestId:site});}finally{await ctx.close();}
  }
 }

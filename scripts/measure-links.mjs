import { chromium } from 'playwright-core';
const site='https://liu-lujia.github.io/';
const exe=process.env.CHROME_PATH || (process.platform==='win32'?'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe':'/usr/bin/google-chrome');
const browser=await chromium.launch({executablePath:exe});
try{
 for(const mobile of [false,true]){
  const ctx=await browser.newContext({viewport:mobile?{width:390,height:844}:{width:1440,height:900},hasTouch:mobile,isMobile:mobile});
  try{
   const p=await ctx.newPage();await p.goto(site);await p.waitForFunction(()=>!!navigator.serviceWorker.controller);
   const cdp=await ctx.newCDPSession(p);await cdp.send('Emulation.setCPUThrottlingRate',{rate:mobile?4:1});
   const values={};
   for(let round=0;round<3;round++){
    for(const [label,selector] of [['archive','header nav a[href="/archive/"]'],['article','.archive-group li a'],['return','#article-back'],['tags','header nav a[href="/tags/"]'],['home','header nav a[href="/"]']]){
     const link=p.locator(selector).first();
     // Desktop includes a deliberate pointer hover. A mobile tap has no hover lead time.
     if(!mobile){await link.hover();await p.waitForTimeout(450);}
     await Promise.all([p.waitForNavigation({waitUntil:'load'}),mobile?link.tap():link.click()]);
     const value=await p.evaluate(()=>performance.getEntriesByType('navigation')[0].loadEventEnd);
     (values[label]??=[]).push(Math.round(value));
    }
   }
   console.log(JSON.stringify({mobile,linkLoadMs:Object.fromEntries(Object.entries(values).map(([k,a])=>[k,a.sort((a,b)=>a-b)[1]]))}));
  }finally{await ctx.close();}
 }
}finally{await browser.close();}

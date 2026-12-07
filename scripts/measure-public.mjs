import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';

const site = 'https://liu-lujia.github.io/';
const exe = process.env.CHROME_PATH || (process.platform === 'win32' ? 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe' : '/usr/bin/google-chrome');
const median = a => Math.round([...a].sort((a,b)=>a-b)[Math.floor(a.length/2)]);
for (const mobile of [false,true]) {
  const ctx = await chromium.launchPersistentContext('', {executablePath:exe, headless:true,
    viewport:mobile?{width:390,height:844}:{width:1440,height:900},isMobile:mobile,hasTouch:mobile});
  try {
    await ctx.addInitScript(() => {
      window.longTasks=[];
      new PerformanceObserver(list=>window.longTasks.push(...list.getEntries().map(e=>e.duration))).observe({type:'longtask',buffered:true});
    });
    const tab=await ctx.newPage();
    await tab.goto(site);
    const post=await tab.locator('#home-posts h2 a').first().getAttribute('href');
    const session=await ctx.newCDPSession(tab);
    await session.send('PWA.install',{manifestId:site});
    try {
      await session.send('PWA.changeAppUserSettings',{manifestId:site,displayMode:'standalone'});
      const [app]=await Promise.all([ctx.waitForEvent('page'),session.send('PWA.launch',{manifestId:site})]);
      await app.waitForFunction(()=>matchMedia('(display-mode: standalone)').matches);
      for (const [mode,page] of [['browser',tab],['pwa',app]]) {
        await page.bringToFront();
        const cdp=await ctx.newCDPSession(page);
        await cdp.send('Emulation.setCPUThrottlingRate',{rate:mobile?4:1});
        await cdp.send('Performance.enable');
        const samples={};
        let displayRequests=0;
        page.on('request',req=>{if(req.url().endsWith('/v2/display'))displayRequests++;});
        for(let cycle=0;cycle<3;cycle++){
          for(const route of ['/','/archive/','/tags/',post]){
            const metrics=async()=> Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map(m=>[m.name,m.value]));
            await page.goto(new URL(route,site).href,{waitUntil:'load'});
            await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
            const cpu=await metrics();
            const d=await page.evaluate(()=>{
              const n=performance.getEntriesByType('navigation')[0], resources=performance.getEntriesByType('resource');
              return {load:n.loadEventEnd, fcp:performance.getEntriesByName('first-contentful-paint')[0]?.startTime,
                resources:resources.length, bytes:resources.reduce((n,r)=>n+r.transferSize,0)+n.transferSize,long:window.longTasks.length};
            });
            const row=samples[route]??={};
            for(const [k,v] of Object.entries({...d,scriptMs:cpu.ScriptDuration*1000,renderMs:(cpu.LayoutDuration+cpu.RecalcStyleDuration)*1000})){
              if(Number.isFinite(v))(row[k]??=[]).push(v);
            }
          }
        }
        const frames=await page.evaluate(async()=>{
          const values=[];let prev;
          for(let i=0;i<60;i++){
            const t=await new Promise(resolve=>requestAnimationFrame(resolve));
            if(prev!=null)values.push(t-prev);prev=t;window.scrollBy(0,10);
          }
          return values.sort((a,b)=>a-b)[Math.floor(values.length*.95)];
        });
        await page.goto(site);
        const theme=await page.evaluate(async()=>{
          const values=[];
          for(let i=0;i<5;i++){
            await new Promise(requestAnimationFrame);
            const start=performance.now();document.querySelector('#theme-toggle').click();
            await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));values.push(performance.now()-start);
          }return values;
        });
        console.log(JSON.stringify({mobile,mode,routes:Object.fromEntries(Object.entries(samples).map(([k,v])=>[k,Object.fromEntries(Object.entries(v).map(([n,a])=>[n,median(a)]))])),scrollP95:Math.round(frames),theme2Frames:median(theme),displayRequests}));
        assert.equal(displayRequests,0);
      }
    } finally {await session.send('PWA.uninstall',{manifestId:site});}
  } finally {await ctx.close();}
}

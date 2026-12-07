import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import {setTimeout as delay} from 'node:timers/promises';

const site='https://liu-lujia.github.io/';
const browser=await chromium.launch({executablePath:process.env.CHROME_PATH || (process.platform==='win32'?'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe':'/usr/bin/google-chrome')});
try {
  const ctx=await browser.newContext();
  try {
    await ctx.addInitScript(()=>localStorage.setItem('blog-author-display-v2',crypto.randomUUID()));
    let calls=0;
    await ctx.route('**/v2/display',async route=>{
      calls++;await delay(300);
      await route.fulfill({json:{active:true,expiresAt:Date.now()+60000},headers:{'Access-Control-Allow-Origin':site.slice(0,-1)}});
    });
    const page=await ctx.newPage();
    await page.goto(site);
    await page.getByRole('link',{name:'文章管理'}).waitFor();
    calls=0;
    await page.evaluate(()=>{
      window.dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true}));
      document.dispatchEvent(new Event('visibilitychange'));
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await delay(600);
    assert.ok(calls>0);
    console.log('Concurrent display checks:',calls);
  }finally{await ctx.close();}
}finally{await browser.close();}

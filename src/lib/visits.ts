// Only count visible public documents. No query strings, fragments or referrer URLs.
const key='lujia-visitor-v1';
let memoryId:string|undefined;
const validId=/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
function uuid(){
  // Some mobile webviews expose getRandomValues but not randomUUID.
  if(typeof crypto.randomUUID==='function')return crypto.randomUUID();
  const bytes=crypto.getRandomValues(new Uint8Array(16));
  bytes[6]=(bytes[6]&15)|64;
  bytes[8]=(bytes[8]&63)|128;
  const hex=Array.from(bytes,n=>n.toString(16).padStart(2,'0')).join('');
  return [hex.slice(0,8),hex.slice(8,12),hex.slice(12,16),hex.slice(16,20),hex.slice(20)].join('-');
}
function visitor(){
  try{
    const id=localStorage.getItem(key);
    if(id && validId.test(id))return id;
    const fresh=memoryId || uuid();
    localStorage.setItem(key,fresh);
    return fresh;
  }catch{return memoryId || (memoryId=uuid());}
}
function source(){
  if(!document.referrer)return 'direct';
  const ref=new URL(document.referrer);
  if(ref.origin===location.origin)return 'internal';
  const host=ref.hostname;
  if(/(^|\.)google\.(com|co\.jp|com\.hk|com\.sg|com\.tw|co\.uk)$/.test(host))return 'google';
  return ['bing.com','baidu.com','github.com','zhihu.com','weixin.qq.com','duckduckgo.com','bilibili.com','sogou.com']
    .find(domain=>domain===host||host.endsWith('.'+domain))??'other';
}
function pageKey(path:string){
  if(/^\/posts\/[a-z0-9-]{1,90}\/$/.test(path))return path;
  if(/^\/(archive|tags)\/[^/]+\/$/.test(path))return path.startsWith('/tags/')?'/tags/':'/archive/';
  return /^\/(?:(?:about|archive|tags|search|rss)\/)?$/.test(path)?path:null;
}
let current=location.pathname;
let pending=true;
let internal=false;
const reasons:Record<string,string>={
  bot:'机器人识别',prefetch:'预加载',author:'作者',limit:'频率限制',
  duplicate:'事件已记录',invalid:'请求格式',path:'非公开路径',catalog:'清单未匹配'
};
const results:Record<string,string>={
  article:'已写入文章和全站统计',page:'已写入全站统计',pending:'已写入全站，文章待核对'
};
async function send(body:string,note:HTMLElement|null){
  const endpoint='https://blog-api.liulujia.workers.dev/v2/visit'+(note?'?check=1':'');
  const start=Date.now();
  for(let attempt=0;attempt<2;attempt++){
    if(attempt){
      await new Promise(resolve=>setTimeout(resolve,900));
      // Never replay a suspended tab's request outside the server deduplication window.
      if(Date.now()-start>30000 || Date.now()<start)return '请求中断，未重试';
    }
    const controller=typeof AbortController==='function'?new AbortController():undefined;
    const timer=setTimeout(()=>controller?.abort(),10000);
    try{
      // Plain text POST, no credentials or custom headers. Reuse the exact event on retry.
      const res=await fetch(endpoint,{
        method:'POST',credentials:'omit',redirect:'error',referrerPolicy:'no-referrer',
        cache:'no-store',keepalive:attempt===0,body,signal:controller?.signal
      });
      if(res.status>=500 && !attempt)continue;
      if(!note)return '';
      const result=res.headers.get('X-Blog-Visit')||'';
      const reason=res.headers.get('X-Blog-Reason')||'';
      if(result==='failed')return 'Worker 已收到，写入失败';
      if(res.status!==204)return '响应异常 HTTP '+res.status;
      if(result==='ignored')return 'Worker 已过滤 · '+(reasons[reason]||'原因未返回');
      return results[result] || '收到 204，未返回写入结果，请核对 Worker 版本';
    }catch{
      if(attempt)return '未获响应 · 检查网络、跨域或浏览器拦截，写入情况未知';
    }finally{clearTimeout(timer);}
  }
  return '';
}
function visible(){
  if(!pending)return;
  const note=document.querySelector<HTMLElement>('[data-visit-debug]');
  const show=(status:string)=>{if(note)note.textContent='访问诊断 V1 · '+status;};
  if(document.visibilityState!=='visible'||('prerendering' in document && document.prerendering)){
    show('未发送 · 等待页面可见');return;
  }
  pending=false;
  const page=pageKey(current);
  if(!page||document.querySelector('meta[name=robots][content*="noindex"]')){
    show('未发送 · 非统计页面');return;
  }
  try{
    // Keep excluding author browsers between logins.
    if(localStorage.getItem('blog-author-display-v2')){
      show('未发送 · 本浏览器有作者标记');return;
    }
  }catch{/* Storage can be unavailable in private mode. */}
  try{
    const payload={page,source:internal?'internal':source(),visitor:visitor(),event:uuid()};
    show('已初始化，正在上报');
    void send(JSON.stringify(payload),note).then(show,()=>show('上报异常，结果未知'));
  }catch{show('未发送 · 浏览器无法生成访问事件');}
}
function navigate(){
  if(current===location.pathname)return;
  current=location.pathname;
  internal=true;
  pending=true;
  visible();
}
document.addEventListener('astro:after-swap',navigate);
document.addEventListener('visibilitychange',visible);
document.addEventListener('prerenderingchange',visible);
window.addEventListener('pageshow',e=>{
  if(e.persisted){current=location.pathname;internal=true;pending=true;}
  visible();
});
visible();

// Only count visible public documents. No query strings, fragments or referrer URLs.
const key='lujia-visitor-v1';
let memoryId:string|undefined;
function visitor(){
  try{
    let id=localStorage.getItem(key);
    if(!id){
      id=crypto.randomUUID();
      localStorage.setItem(key,id);
    }
    return id;
  }catch{return memoryId??=crypto.randomUUID();}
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
function visible(){
  if(!pending||document.visibilityState!=='visible'||('prerendering' in document && document.prerendering))return;
  pending=false;
  const page=pageKey(current);
  if(!page||document.querySelector('meta[name=robots][content*="noindex"]'))return;
  try{
    // The author marker also excludes the author's own browser between logins.
    if(localStorage.getItem('blog-author-display-v2'))return;
  }catch{/* Storage can be unavailable in private mode. */}
  try{
    const payload={page,source:internal?'internal':source(),visitor:visitor(),event:crypto.randomUUID()};
    void fetch('https://blog-api.liulujia.workers.dev/v2/visit',{
      method:'POST',credentials:'omit',redirect:'error',referrerPolicy:'no-referrer',
      cache:'no-store',keepalive:true,body:JSON.stringify(payload)
    }).catch(()=>{});
  }catch{/* A failed counter must never break navigation. */}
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

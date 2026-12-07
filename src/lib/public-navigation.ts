export let referringPage = document.referrer;

// Keep static URLs and native navigation for unsupported browsers, external sites and private routes.
const publicPage = /^\/(?:|(?:about|archive|tags)\/|(?:posts|archive|tags)\/[^/?#]+\/)$/;
document.addEventListener('click', event=>{
  const link=event.target instanceof Element ? event.target.closest<HTMLAnchorElement>('a[href]') : null;
  if(event.button===0 && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey){
    try{
      const key='brand-clicks', now=Date.now();
      if(link?.matches('.site-header .brand')){
        const clicks=(JSON.parse(sessionStorage.getItem(key) || '[]') as number[]).filter(t=>t>=now-3500);
        clicks.push(now);
        if(clicks.length>=5){
          sessionStorage.removeItem(key);event.preventDefault();location.assign('/admin/');return;
        }
        sessionStorage.setItem(key,JSON.stringify(clicks));
      } else sessionStorage.removeItem(key);
    }catch{}
  }
  if(link && (!navigator.serviceWorker?.controller || !publicPage.test(link.pathname) || link.origin!==location.origin)){
    link.dataset.astroReload='';
  }
},true);

document.addEventListener('astro:before-swap', event=>{
  referringPage=event.from.href;
  event.newDocument.documentElement.dataset.theme=document.documentElement.dataset.theme;
});

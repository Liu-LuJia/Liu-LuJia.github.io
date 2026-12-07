export let referringPage = document.referrer;

// Keep static URLs and native navigation for unsupported browsers, external sites and private routes.
const publicPage = /^\/(?:|(?:about|archive|tags)\/|(?:posts|archive|tags)\/[^/?#]+\/)$/;
document.addEventListener('click', event=>{
  const link=event.target instanceof Element ? event.target.closest<HTMLAnchorElement>('a[href]') : null;
  if(link && (!navigator.serviceWorker?.controller || !publicPage.test(link.pathname) || link.origin!==location.origin)){
    link.dataset.astroReload='';
  }
},true);

document.addEventListener('astro:before-swap', event=>{
  referringPage=event.from.href;
  event.newDocument.documentElement.dataset.theme=document.documentElement.dataset.theme;
});

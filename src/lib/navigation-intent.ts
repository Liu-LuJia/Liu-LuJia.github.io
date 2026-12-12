// A deliberate hover or touch can start the next public document while the current one remains interactive.
if ('serviceWorker' in navigator && !(navigator as Navigator & {connection?:{saveData:boolean}}).connection?.saveData) {
  let timer: ReturnType<typeof setTimeout>;
  const linkAt = (target: EventTarget|null) => target instanceof Element ? target.closest<HTMLAnchorElement>('a[href]') : null;
  function warm(link: HTMLAnchorElement|null) {
    if (!link || link.target || link.hasAttribute('download') || link.origin !== location.origin ||
        link.pathname === location.pathname || link.search || link.hash) return;
    navigator.serviceWorker.controller?.postMessage({type:'public-navigation',path:link.pathname});
  }
  document.addEventListener('pointerover',event=>{
    if(event.pointerType!=='mouse')return;
    const link=linkAt(event.target);
    if(link && link!==linkAt(event.relatedTarget)){
      clearTimeout(timer);timer=setTimeout(()=>warm(link),50);
    }
  });
  document.addEventListener('pointerout',event=>{
    if(linkAt(event.target)!==linkAt(event.relatedTarget))clearTimeout(timer);
  });
  document.addEventListener('pointerdown',event=>{
    if(event.isPrimary && event.button===0 && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey)warm(linkAt(event.target));
  },{passive:true});
  const connection=(navigator as Navigator & {connection?:{effectiveType?:string}}).connection;
  if(!/2g|3g/.test(connection?.effectiveType ?? '')){
    const prepareMenu=()=>{
      if(document.visibilityState!=='visible')return;
      document.querySelectorAll<HTMLAnchorElement>('.site-header nav a').forEach(warm);
    };
    navigator.serviceWorker.ready.then(()=>{
      if('requestIdleCallback' in window)window.requestIdleCallback(prepareMenu,{timeout:1500});
      else setTimeout(prepareMenu,300);
    });
  }
}

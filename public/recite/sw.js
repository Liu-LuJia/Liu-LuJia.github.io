// Recite only: fresh network navigation, no persistent cache or private data handling.
self.addEventListener('activate', event => {event.waitUntil(self.clients.claim())});
self.addEventListener('fetch', event => {
  const request=event.request,url=new URL(request.url);
  if(request.method!=='GET'||url.origin!==self.location.origin||!url.pathname.startsWith('/recite/'))return;
  if(request.mode==='navigate')event.respondWith(fetch(request,{cache:'no-store'}));
});

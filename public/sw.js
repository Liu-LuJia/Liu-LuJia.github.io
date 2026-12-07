// Revalidate navigations and the search index on the network. No app-managed cache.
self.addEventListener('activate', event => {
  event.waitUntil(self.clients.claim());
});

// One anonymous, same-origin public HTML response may be handed to the initiating page's
// imminent click. No persistent cache; reloads and private routes always use the network.
let intent;
const publicPage = /^\/(?:|(?:about|archive|tags)\/|(?:posts|archive|tags)\/[^/?#]+\/)$/;
self.addEventListener('message', event => {
  const path = event.data?.path;
  if (event.data?.type !== 'public-navigation' || typeof path !== 'string' || !publicPage.test(path) ||
      !event.source?.id || new URL(event.source.url).origin !== self.location.origin) return;
  const url = new URL(path, self.location.origin);
  if (url.pathname !== path || url.origin !== self.location.origin) return;
  const now = Date.now();
  if (intent?.url === url.href && intent.client === event.source.id && now < intent.until) return;
  const job = {url:url.href, client:event.source.id, source:event.source.url, until:now+4000};
  intent = job;
  job.response = fetch(url, {credentials:'omit', cache:'no-store', redirect:'error', signal:AbortSignal.timeout(8000), headers:{Accept:'text/html'}})
    .then(response => {
      job.until = Math.min(job.until, Date.now()+1000);
      return response.ok && response.headers.get('Content-Type')?.includes('text/html') &&
        !/private|no-store/i.test(response.headers.get('Cache-Control') || '') ? response : null;
    }).catch(() => null);
  event.waitUntil(job.response.then(()=>{setTimeout(()=>{if(intent===job)intent=undefined;},1000);}));
});

self.addEventListener('fetch', event => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin) return;
  const publicDocument = publicPage.test(url.pathname) && (request.mode === 'navigate' || request.destination === '');
  if (publicDocument || request.mode === 'navigate' || url.pathname === '/search-index.json') {
    const fresh = () => fetch(request, { cache: 'no-store' });
    const job = intent;
    if (publicDocument && job && job.url === url.href && (job.client === (event.replacesClientId || event.clientId) || job.source === request.referrer) &&
        Date.now() < job.until && request.cache !== 'reload' && request.cache !== 'no-cache') {
      intent = undefined;
      event.respondWith(job.response.then(response => response || fresh()));
    } else event.respondWith(fresh());
  }
});

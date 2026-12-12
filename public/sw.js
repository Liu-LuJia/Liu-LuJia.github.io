// Revalidate navigations and the search index on the network. No app-managed cache.
self.addEventListener('activate', event => {
  event.waitUntil(self.clients.claim());
});

// One anonymous, same-origin public HTML response may be handed to the initiating page's
// imminent click. No persistent cache; reloads and private routes always use the network.
const intents = new Map();
const publicPage = /^\/(?:|(?:about|archive|tags)\/|(?:posts|archive|tags)\/[^/?#]+\/)$/;
self.addEventListener('message', event => {
  const path = event.data?.path;
  if (event.data?.type !== 'public-navigation' || typeof path !== 'string' || !publicPage.test(path) ||
      !event.source?.id || new URL(event.source.url).origin !== self.location.origin) return;
  const url = new URL(path, self.location.origin);
  if (url.pathname !== path || url.origin !== self.location.origin) return;
  const now = Date.now();
  const key = event.source.id + ':' + url.href;
  const previous = intents.get(key);
  if (previous && now < previous.until) return;
  const lifetime = /^\/(?:archive\/|tags\/|about\/)?$/.test(path) ? 12000 : 1500;
  const job = {until:now+lifetime};
  if (intents.size >= 12) intents.delete(intents.keys().next().value);
  intents.set(key,job);
  job.response = fetch(url, {credentials:'omit', cache:'no-store', redirect:'error', signal:AbortSignal.timeout(8000), headers:{Accept:'text/html'}})
    .then(response => {
      return response.ok && response.headers.get('Content-Type')?.includes('text/html') &&
        !/private|no-store/i.test(response.headers.get('Cache-Control') || '') ? response : null;
    }).catch(() => null);
  event.waitUntil(job.response.then(response=>{
    if (!response && intents.get(key)===job) intents.delete(key);
    setTimeout(()=>{if(intents.get(key)===job)intents.delete(key);},lifetime);
  }));
});

self.addEventListener('fetch', event => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin) return;
  const publicDocument = publicPage.test(url.pathname) && (request.mode === 'navigate' || request.destination === '');
  if (publicDocument || request.mode === 'navigate' || url.pathname === '/search-index.json') {
    const fresh = () => fetch(request, { cache: 'no-store' });
    const key = (event.replacesClientId || event.clientId) + ':' + url.href;
    const job = intents.get(key);
    intents.delete(key);
    if (publicDocument && job &&
        Date.now() < job.until && request.cache !== 'reload' && request.cache !== 'no-cache') {
      event.respondWith(job.response.then(response => response || fresh()));
    } else event.respondWith(fresh());
  }
});

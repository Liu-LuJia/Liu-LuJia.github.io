// Revalidate navigations and the search index on the network. No app-managed cache.
self.addEventListener('activate', event => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('fetch', event => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin) return;
  if (request.mode === 'navigate' || url.pathname === '/search-index.json') {
    event.respondWith(fetch(request, { cache: 'no-store' }));
  }
});

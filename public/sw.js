// No speculative fetches. Older tabs may still send intent messages; ignore them.
self.addEventListener('install', event => event.waitUntil(self.skipWaiting()));
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));

const listing = /^\/(?:|(?:about|archive|tags|rss)\/|(?:archive|tags)\/[^/]+\/)$/;
const post = /^\/posts\/[a-z0-9-]+\/$/;
const versioned = /^\/_astro\/[^/]+\.[\w-]{8,}\.(?:js|css|woff2?|ttf)$/;

// Only consult the browser's HTTP cache, never Cache Storage. A cache-only miss
// cannot start a second network request. Do not inherit Pages' ten-minute TTL.
async function readListing(request) {
  try {
    const hit = await fetch(request.url, {
      cache: 'only-if-cached', mode: 'same-origin', credentials: 'omit', redirect: 'error'
    });
    const age = Date.now() - Date.parse(hit.headers.get('Date') || '');
    if (hit.status === 200 && age >= 0 && age < 30000 &&
        hit.headers.get('Content-Type')?.startsWith('text/html') &&
        !/no-store|private|no-cache|must-revalidate|max-age=0/i.test(hit.headers.get('Cache-Control') || '')) {
      return hit;
    }
  } catch { /* Missing entry or no support for cache-only reads. */ }
  return fetch(request, {cache: 'no-cache', credentials: 'omit'});
}

self.addEventListener('fetch', event => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin ||
      request.cache === 'only-if-cached') return;
  const path = url.pathname;
  const ordinary = request.cache === 'default' && !url.search && !request.headers.has('Authorization');
  if (ordinary && versioned.test(path)) {
    event.respondWith(fetch(request, {cache: 'force-cache', credentials: 'omit'}));
    return;
  }
  if (request.mode !== 'navigate' && request.destination !== '' && path !== '/search-index.json') return;
  if (ordinary && listing.test(path)) {
    event.respondWith(readListing(request));
  } else if (ordinary && (post.test(path) || path === '/search-index.json')) {
    // Validate on every read, including deleted posts. Reuse bytes on 304.
    event.respondWith(fetch(request, {cache: 'no-cache', credentials: 'omit'}));
  } else {
    // Explicit reloads, private routes, queries and unknown paths never use stored data.
    event.respondWith(fetch(request, {cache: 'no-store'}));
  }
});

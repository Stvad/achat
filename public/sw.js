// App shell cache. Hand-written so it stays easy to reason about: updates must reach
// phones on the next launch, and the app must still open with no network.
//
// Page loads try the network first, so a deploy shows up at once. /assets/* names contain
// a content hash, so those are safe to serve from cache forever. Matrix traffic is on other
// origins and is never touched here.
const CACHE = 'achat-shell-v1'
const NETWORK_WAIT_MS = 4000

self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()))

const page = async request => {
  const cache = await caches.open(CACHE)
  const cached = await cache.match('/')
  const fresh = fetch(request).then(response => {
    if (response.ok) void cache.put('/', response.clone())
    return response
  })
  if (!cached) return fresh
  const timeout = new Promise(resolve => setTimeout(() => resolve(cached), NETWORK_WAIT_MS))
  return Promise.race([fresh.catch(() => cached), timeout])
}

const asset = async request => {
  const cache = await caches.open(CACHE)
  const cached = await cache.match(request)
  if (cached) return cached
  const response = await fetch(request)
  if (response.ok) void cache.put(request, response.clone())
  return response
}

self.addEventListener('fetch', event => {
  const {request} = event
  const url = new URL(request.url)
  if (request.method !== 'GET' || url.origin !== self.location.origin) return
  if (request.mode === 'navigate') event.respondWith(page(request))
  else if (url.pathname.startsWith('/assets/')) event.respondWith(asset(request))
})

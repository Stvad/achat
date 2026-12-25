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
  if (request.method !== 'GET' || url.origin !== self.location.origin || url.pathname.startsWith('/push/')) return
  if (request.mode === 'navigate') event.respondWith(page(request))
  else if (url.pathname.startsWith('/assets/')) event.respondWith(asset(request))
})

// Push. iOS takes the subscription away from an app that receives a push without showing a
// notification, so every push shows one, whatever is in it and whatever else fails.
//
// The only pushes so far are the delivery test's (docs/roadmap.md, Notifications). Reports of
// what arrived are stored first and deleted once the server has them, so none is lost offline.
const REPORTS = 'achat-push-reports-v1'

const readPing = data => {
  try {
    const {pingId, deviceId, sentAt} = data.json()
    return typeof pingId === 'string' && typeof deviceId === 'string' && Number.isFinite(sentAt) ? {pingId, deviceId, sentAt} : null
  } catch {
    return null
  }
}

const sendReports = async () => {
  const cache = await caches.open(REPORTS)
  await Promise.all((await cache.keys()).map(async key => {
    const report = await (await cache.match(key))?.json()
    if (!report) return
    const response = await fetch('/push/test/received', {
      method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({...report, reportedAt: Date.now()}),
    })
    if (response.status < 500) await cache.delete(key)
  }))
}

const storeReport = async report => {
  const cache = await caches.open(REPORTS)
  await cache.put(`/push/test/received/${report.pingId}`, new Response(JSON.stringify(report)))
}

const handlePush = async (data, receivedAt) => {
  const ping = readPing(data)
  const time = ping && new Date(ping.sentAt).toLocaleTimeString([], {hour: '2-digit', minute: '2-digit'})
  // Awaited first: a push that couldn't be shown must not be reported as having arrived.
  await self.registration.showNotification('achat', {
    body: ping ? `Test notification, sent at ${time}. Nothing to do.` : 'Something new.', icon: '/icon-192.png',
  })
  if (!ping) return
  await storeReport({pingId: ping.pingId, deviceId: ping.deviceId, receivedAt})
  await sendReports().catch(() => {}) // usually offline; the next push or app start sends it
}

self.addEventListener('push', event => event.waitUntil(handlePush(event.data, Date.now())))

self.addEventListener('message', event => {
  if (event.data === 'send-push-reports') event.waitUntil(sendReports())
})

const openApp = async () => {
  const [open] = await self.clients.matchAll({type: 'window', includeUncontrolled: true})
  return open ? open.focus() : self.clients.openWindow('/')
}

self.addEventListener('notificationclick', event => {
  event.notification.close()
  event.waitUntil(openApp())
})

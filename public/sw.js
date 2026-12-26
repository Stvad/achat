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

/** For the offer to reload (src/app/updates.ts). Told from here because this sees every part that's asked
 *  for, also those that a package or a worker loads by itself. */
const tellMissing = async () => (await self.clients.matchAll({type: 'window'})).forEach(open => open.postMessage('part-missing'))

const asset = async request => {
  const cache = await caches.open(CACHE)
  const cached = await cache.match(request)
  if (cached) return cached
  // For a file that a deploy took away, the server answers with the app's page. Keeping that, here or
  // in the browser's own cache, would break the file for good if another deploy brings it back.
  const response = await fetch(request, {cache: 'no-cache'})
  if (response.headers.get('content-type')?.startsWith('text/html')) void tellMissing()
  else if (response.ok) void cache.put(request, response.clone())
  return response
}

// What another app shares with achat (`share_target` in the manifest). It stays on the device: it
// waits here until the person picks a conversation for it (src/features/shareTarget/shared.ts).
// Any website can post here too, so nothing may be sent without asking.
const SHARED = 'achat-shared-v1'

const keepShared = async request => {
  try {
    // First, or if this one can't be kept, an earlier one would be offered as if it were this.
    await caches.delete(SHARED)
    await (await caches.open(SHARED)).put('/share', new Response(await request.formData()))
  } catch (error) {
    console.warn('What was shared couldn’t be kept', error)
  }
  return Response.redirect(`${self.location.origin}/#/screen/share`, 303)
}

// Extensions of rooms that the person turned on (src/app/extensions/approvals.ts). The address ends with
// the hash of the code. Nothing else may be answered here: not the network, not the app's page.
const EXTENSIONS = 'achat-extensions-v1'

const extension = async pathname => {
  const code = await (await (await caches.open(EXTENSIONS)).match(pathname))?.arrayBuffer()
  const hash = code && [...new Uint8Array(await crypto.subtle.digest('SHA-256', code))].map(byte => byte.toString(16).padStart(2, '0')).join('')
  return hash && pathname.endsWith(`/${hash}.js`)
    ? new Response(code, {headers: {'Content-Type': 'text/javascript'}})
    : new Response(null, {status: 404})
}

self.addEventListener('fetch', event => {
  const {request} = event
  const url = new URL(request.url)
  if (request.method === 'POST' && url.origin === self.location.origin && url.pathname === '/share') return event.respondWith(keepShared(request))
  if (request.method !== 'GET' || url.origin !== self.location.origin || url.pathname.startsWith('/push/')) return
  if (url.pathname.startsWith('/extension/')) event.respondWith(extension(url.pathname))
  else if (request.mode === 'navigate') event.respondWith(page(request))
  else if (url.pathname.startsWith('/assets/')) event.respondWith(asset(request))
})

// Push. iOS takes the subscription away from an app that receives a push without showing a
// notification, so every push shows one, whatever is in it and whatever else fails.
//
// Three kinds arrive: new messages (worker/matrixPush.ts), reminders (worker/reminders.ts) and the
// delivery test's pings (docs/notification-test.md). The test's reports of what arrived are
// stored first and deleted once the server has them, so none is lost offline.
const REPORTS = 'achat-push-reports-v1'

const readJson = data => {
  try {
    return data.json() ?? {}
  } catch {
    return {}
  }
}

const readPing = ({pingId, deviceId, sentAt}) =>
  typeof pingId === 'string' && typeof deviceId === 'string' && Number.isFinite(sentAt) ? {pingId, deviceId, sentAt} : null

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

const handlePing = async (ping, receivedAt) => {
  const time = new Date(ping.sentAt).toLocaleTimeString([], {hour: '2-digit', minute: '2-digit'})
  // Awaited first: a push that couldn't be shown must not be reported as having arrived.
  await self.registration.showNotification('achat', {body: `Test notification, sent at ${time}. Nothing to do.`, icon: '/icon-192.png'})
  await storeReport({pingId: ping.pingId, deviceId: ping.deviceId, receivedAt})
  await sendReports().catch(() => {}) // usually offline; the next push or app start sends it
}

/** What the app left here under `key`, for what the server can't be told. */
const stored = async (name, path, key) => {
  try {
    return (await (await (await caches.open(name)).match(path))?.json())?.[key]
  } catch {
    return undefined
  }
}
const roomName = roomId => stored('achat-room-names-v1', '/room-names', roomId)

// What it's about, only this device knows (src/features/reminderPush.ts).
const handleReminder = async ({id}) => {
  const {roomName = 'achat', roomId, eventId} = await stored('achat-reminders-v1', '/reminders', id) ?? {}
  await self.registration.showNotification(roomName, {
    body: 'Reminder about a message', icon: '/icon-192.png', tag: `reminder:${id}`, renotify: true, data: {roomId, eventId},
  })
}

const handleMessage = async ({roomId, eventId, unread}) => {
  const windows = await self.clients.matchAll({type: 'window', includeUncontrolled: true}).catch(() => [])
  const inUse = windows.some(({visibilityState}) => visibilityState === 'visible')
  // One notification per room: a newer message replaces the last.
  await self.registration.showNotification(await roomName(roomId) ?? 'achat', {
    body: 'New message', icon: '/icon-192.png', tag: roomId, renotify: !inUse, silent: inUse, data: {roomId, arrived: eventId},
  })
  // The app is on screen and shows the message itself.
  if (inUse) (await self.registration.getNotifications({tag: roomId})).forEach(notification => notification.close())
  if (Number.isSafeInteger(unread)) await self.navigator.setAppBadge?.(unread)
}

const handlePush = async (data, receivedAt) => {
  const push = readJson(data)
  const ping = readPing(push)
  if (ping) return handlePing(ping, receivedAt)
  if (push.type === 'message' && typeof push.roomId === 'string') return handleMessage(push)
  if (push.type === 'reminder' && typeof push.id === 'string') return handleReminder(push)
  await self.registration.showNotification('achat', {body: 'Something new.', icon: '/icon-192.png'})
}

self.addEventListener('push', event => event.waitUntil(handlePush(event.data, Date.now())))

self.addEventListener('message', event => {
  if (event.data === 'send-push-reports') event.waitUntil(sendReports())
})

const openApp = async ({roomId, eventId, arrived} = {}) => {
  const [open] = await self.clients.matchAll({type: 'window', includeUncontrolled: true})
  // As `messageHref` and `arrivedHref` in src/app/route.ts make it. Only the app can tell whether what arrived is in a thread.
  const place = [roomId, ...(eventId ? ['message', eventId] : arrived ? ['arrived', arrived] : [])]
  if (!open) return self.clients.openWindow(roomId ? `/#/room/${place.map(encodeURIComponent).join('/')}` : '/')
  if (roomId) open.postMessage({openRoom: roomId, atMessage: eventId, arrived})
  return open.focus()
}

self.addEventListener('notificationclick', event => {
  event.notification.close()
  event.waitUntil(openApp(event.notification.data ?? undefined))
})

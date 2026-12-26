// App shell cache. Hand-written so it stays easy to reason about: updates must reach
// phones on the next launch, and the app must still open with no network.
//
// Page loads try the network first, so a deploy shows up at once. Without one, the last version opens
// that has started here, because only of that one all parts are known to be kept. /assets/* names
// contain a content hash, so those are safe to serve from cache. Matrix traffic is on other origins
// and is never touched here.
importScripts('/sw/decrypt.js', '/sw/words.js')

const CACHE = 'achat-shell-v1'
const NETWORK_WAIT_MS = 4000

self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()))

/** As in public/_headers. Extensions can write to the cache, and the browser goes by the headers from there:
 *  with others, a page of theirs could ask for the passkey that merges, or take hold of the window that may
 *  (docs/decisions/0015-merging-with-a-passkey.md). So all but one are ours. What that one allows, extensions can do anyway. */
const HEADERS = {
  'Content-Type': 'text/html; charset=utf-8', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer',
  'Permissions-Policy': 'camera=(), geolocation=(self), microphone=(self), publickey-credentials-get=(), publickey-credentials-create=()',
}
const keptPage = async cache => {
  const kept = await cache.match('/')
  const policy = kept?.headers.get('Content-Security-Policy')
  return kept ? new Response(kept.body, {headers: {...HEADERS, ...(policy && {'Content-Security-Policy': policy})}}) : null
}

/** The newest page, before the app has started from it. */
const NEXT = '/next'

const page = async request => {
  const cache = await caches.open(CACHE)
  const cached = await keptPage(cache)
  const fresh = fetch(request).then(response => {
    if (response.ok && new URL(request.url).pathname === '/') void cache.put(NEXT, response.clone())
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
  if (isPage(response)) void tellMissing()
  else if (response.ok) void cache.put(request, response.clone())
  return response
}

const isPage = response => response.headers.get('content-type')?.startsWith('text/html')

/** Keeps every part that `text` names, and that those name in turn. Gives their addresses. */
const keepParts = async (cache, text, naming, paths = new Set()) => {
  for (const [, name] of text.matchAll(naming)) {
    const path = `/assets/${name}`
    if (paths.has(path)) continue
    paths.add(path)
    let part = await cache.match(path)
    if (!part) {
      part = await fetch(path, {cache: 'no-cache'})
      if (part.ok && !isPage(part)) await cache.put(path, part.clone())
      // A deploy took it away, or it's only a name inside some package.
      else if (naming === TO_START) throw new Error(`${path} isn’t there`)
      else continue
    }
    if (name.endsWith('.js')) await keepParts(cache, await part.text(), naming, paths)
  }
  return paths
}
/** As Vite names what starting takes: workers, the engine, styles. */
const TO_START = /\bassets\/([\w.-]+\.(?:js|css|wasm))/g
/** Also what's loaded only when somebody needs it, such as the emoji. */
const ALL = /(?:\bassets|\.)\/([\w.-]+\.(?:js|css|wasm))/g

/** The app has started from the script at `entry`, so its version is the one to open without a connection from
 *  now on. What it takes to start is usually here by then, and the rest comes after that. */
const keepVersion = async entry => {
  const cache = await caches.open(CACHE)
  const isOwn = async page => !!page?.ok && (await page.clone().text()).includes(`"${entry}"`)
  const own = async page => (await isOwn(page) ? page : null)
  const kept = await own(await cache.match('/'))
  const page = kept ?? await own(await cache.match(NEXT)) ?? await own(await fetch('/', {cache: 'no-cache'}))
  if (!page) return // a deploy came in between
  // First, because an older version mustn't open what a newer engine has written.
  if (!kept) await cache.delete('/')
  const text = await page.clone().text()
  await keepParts(cache, text, TO_START)
  await cache.put('/', page)
  const needed = await keepParts(cache, text, ALL)
  const isOld = ({url}) => new URL(url).pathname.startsWith('/assets/') && !needed.has(new URL(url).pathname)
  await Promise.all((await cache.keys()).filter(isOld).map(request => cache.delete(request)))
}
/** One after the other, or one could delete what the next has just got. */
let keeping = Promise.resolve()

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
  // Not part of the app: the owner merges there with a passkey (merge/). Only the server may say what it is.
  if (url.pathname.startsWith('/merge/')) return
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

/** For every notification. Android draws `badge` small and in one colour, from its transparency alone, and
 *  shows a bell for an installed app without it. */
const LOOK = {icon: '/icon-192.png', badge: '/badge-96.png'}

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
  await self.registration.showNotification('achat', {body: `Test notification, sent at ${time}. Nothing to do.`, ...LOOK})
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
// Holds /rooms and /show. The app writes them (src/features/messagePush.ts), and deletes them at sign-out.
const KEPT = 'achat-room-names-v1'

// What it's about, only this device knows (src/features/reminderPush.ts).
const handleReminder = async ({id}) => {
  const {roomName = 'achat', roomId, eventId} = await stored('achat-reminders-v1', '/reminders', id) ?? {}
  await self.registration.showNotification(roomName, {
    body: 'Reminder about a message', ...LOOK, tag: `reminder:${id}`, renotify: true, data: {roomId, eventId},
  })
}

const READ_MS = 1000
const pause = ms => new Promise(resolve => setTimeout(resolve, ms))
/** Those that show the app. The page for merging is at the same address, but it shows no messages and opens no conversation. */
const openWindows = async () => (await self.clients.matchAll({type: 'window', includeUncontrolled: true}).catch(() => []))
  .filter(({url}) => !new URL(url).pathname.startsWith('/merge/'))

/** What a message says. Undefined, after a second at most, if that can't be told or must not be shown. */
const readMessage = async ({roomId, sender, event: {type, content} = {}}, encrypted) => {
  // achat itself warns about a message that should have been encrypted. A notification has no place for
  // that, so the room must be known not to be. Invitations never are encrypted.
  if (type !== 'm.room.encrypted') return encrypted === false || type === 'm.room.member' ? self.words.describe(type, content) : undefined
  let tooLate = false
  const read = async () => {
    const running = (await openWindows()).length > 0
    for (;;) {
      const message = await self.decryptMessage({roomId, sender: sender?.id, content})
      if (message?.type === 'm.room.member') return undefined // membership is never encrypted
      if (message) return self.words.describe(message.type, {...message.content, 'm.relates_to': content['m.relates_to']})
      if (message === null || !running || tooLate) return undefined
      await pause(100) // an open achat may be getting the key just now
    }
  }
  const text = await Promise.race([read(), pause(READ_MS)])
  tooLate = true
  return text
}

/** One notification for each thread, and one for what's said in the room itself. The room's id alone is for
 *  a message that may be in either. src/features/messagePush.ts takes them down by these. */
const tagOf = (roomId, threadId) => (threadId === undefined ? roomId : `${roomId} ${threadId ?? 'room'}`)

let turn = Promise.resolve()
/** One at a time and in the order they came, because each adds to what the last one shows. One that
 *  gets stuck or fails doesn't hold up the next. */
const inTurn = show => (turn = Promise.race([turn, pause(2 * READ_MS)]).then(show, show))

/** What the person chose to see. Nothing if it isn't there, as after signing out. */
const chosen = async () => await stored(KEPT, '/show', 'show') ?? 'nothing'

const handleMessage = async push => {
  const {roomId, eventId, unread} = push
  const {words} = self
  const about = stored(KEPT, '/rooms', roomId).then(room => room ?? {})
  const reading = chosen().then(async show => (show === 'message' ? readMessage(push, (await about).encrypted) : undefined))
    .catch(error => console.warn('A message couldn’t be read', error))
  await inTurn(async () => {
    const [room, read] = await Promise.all([about, reading])
    const inUse = (await openWindows()).some(({visibilityState}) => visibilityState === 'visible')
    // Only now, because it may have changed meanwhile.
    const show = await chosen()
    const threadId = show === 'nothing' ? undefined : push.threadId
    const tag = tagOf(roomId, threadId)
    const [last] = await self.registration.getNotifications({tag}).catch(() => [])
    const text = show === 'message' ? read : undefined
    const who = show === 'nothing' ? '' : words.oneLine(push.sender?.name) || words.oneLine(push.sender?.id)
    const roomName = show === 'nothing' ? '' : room.name ?? words.oneLine(push.room)
    const {arrived, lines: earlier = []} = last?.data?.show === show ? last.data : {}
    // The homeserver sends one again if it didn't hear that it arrived.
    const lines = earlier.length && arrived === eventId ? earlier : words.addLine(earlier, {who, text})
    const others = lines.some(line => line.who !== who)
    // A direct chat is usually called what the other person is. The name alone doesn't show that: in a
    // group anyone can take the group's, and then write "Ann: I quit".
    const titleSaysWho = !roomName || (push.sender?.id === room.person && words.oneLine(roomName) === who)
    const where = roomName || who
    const title = threadId && where ? `Thread ${titleSaysWho ? 'with' : 'in'} ${where}` : where || 'achat'
    // A newer one replaces the last with this tag.
    await self.registration.showNotification(title, {
      body: words.toBody(lines, others || !titleSaysWho),
      ...LOOK, tag, renotify: !inUse, silent: inUse, data: {roomId, threadId, arrived: eventId, lines, show},
    })
    // The app is on screen and shows the message itself.
    if (inUse) (await self.registration.getNotifications({tag})).forEach(notification => notification.close())
  })
  if (Number.isSafeInteger(unread)) await self.navigator.setAppBadge?.(unread)
}

const handlePush = async (data, receivedAt) => {
  const push = readJson(data)
  const ping = readPing(push)
  if (ping) return handlePing(ping, receivedAt)
  if (push.type === 'message' && typeof push.roomId === 'string') return handleMessage(push)
  if (push.type === 'reminder' && typeof push.id === 'string') return handleReminder(push)
  await self.registration.showNotification('achat', {body: 'Something new.', ...LOOK})
}

self.addEventListener('push', event => event.waitUntil(handlePush(event.data, Date.now())))

self.addEventListener('message', event => {
  if (event.data === 'send-push-reports') event.waitUntil(sendReports())
  if (typeof event.data?.started === 'string') event.waitUntil(keeping = keeping.then(() => keepVersion(event.data.started))
    .catch(error => console.warn('This version isn’t kept for the time without a connection', error)))
})

const openApp = async ({roomId, eventId, threadId, arrived} = {}) => {
  const [open] = await openWindows()
  // As `messageHref`, `threadHref` and `arrivedHref` in src/app/route.ts make it. The app looks whether what arrived is in a thread.
  const place = [roomId, ...(eventId ? ['message', eventId] : threadId ? ['thread', threadId] : arrived ? ['arrived', arrived] : [])]
  if (!open) return self.clients.openWindow(roomId ? `/#/room/${place.map(encodeURIComponent).join('/')}` : '/')
  if (roomId) open.postMessage({openRoom: roomId, atMessage: eventId, inThread: threadId ?? undefined, arrived})
  return open.focus()
}

self.addEventListener('notificationclick', event => {
  event.notification.close()
  event.waitUntil(openApp(event.notification.data ?? undefined))
})

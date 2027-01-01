// App shell cache. Hand-written so it stays easy to reason about: updates must reach
// phones on the next launch, and the app must still open with no network. The rules it keeps to, to read before changing
// anything here, are in docs/decisions/0008-deploying.md.
//
// Page loads try the network first, so a deploy shows up at once. Only when it brings another engine, which is large, does
// the version before run on until all of the new one is here (`mayRunOn`). /assets/* names contain
// a content hash, so those are safe to serve from cache forever. Matrix traffic is on other
// origins and is never touched here.
importScripts('/sw/kept.js', '/sw/pictures.js', '/sw/decrypt.js', '/sw/words.js', '/sw/notes.js', '/sw/onScreen.js', '/sw/pushes.js', '/sw/tap.js', '/sw/texts.js', '/sw/login.js', '/sw/deliveries.js', '/sw/fetchKey.js')

const CACHE = 'achat-shell-v1'
const NETWORK_WAIT_MS = 4000
/** When this service worker took over from the one before. */
const SINCE = '/since'

self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', event => {
  // Not waited for: the browser may hold back pages until this is over.
  void caches.open(CACHE).then(async cache => {
    await cache.delete(SINCE) // or it would go on saying since when the one before was here, if this can't be kept
    await cache.put(SINCE, Response.json({at: Date.now()}))
  }).catch(() => {})
  event.waitUntil(self.clients.claim())
})

/** As in public/_headers. Extensions can write to the cache, and the browser goes by the headers from there:
 *  with others, a page of theirs could ask for the owner's fingerprint, and achat allows no passkeys
 *  (docs/decisions/0015-merging-with-a-passkey.md). So all but one are ours. What that one allows, extensions can do anyway. */
const HEADERS = {
  'Content-Type': 'text/html; charset=utf-8', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer',
  'Permissions-Policy': 'camera=(), geolocation=(self), microphone=(self), publickey-credentials-get=(), publickey-credentials-create=()',
}
const keptPart = path => caches.open(CACHE).then(cache => cache.match(path)).catch(() => undefined)
/** Without taking it: Chromium doesn't give back the room of a deleted file while somebody holds an answer with it that they haven't read. */
const isHere = path => caches.open(CACHE).then(cache => cache.keys(path)).then(({length}) => length > 0).catch(() => false)
/** A page that's kept. The browser can lose anything of what's kept, also only what's in it, and then reading it fails or
 *  brings nothing. achat has to open all the same, so that counts as not kept: null. */
const keptPage = async (path = '/') => {
  const kept = await keptPart(path)
  const text = await kept?.text().catch(() => '')
  const policy = kept?.headers.get('Content-Security-Policy')
  return text ? new Response(text, {headers: {...HEADERS, ...(policy && {'Content-Security-Policy': policy})}}) : null
}
const keptText = async path => await (await keptPage(path))?.text() ?? ''

/** The newest page there was, whether all of its parts are here or not. */
const NEWEST = '/newest'
/** The page that was kept before the one that's kept now, until that one has run. */
const BEFORE = '/before'

/** Only with every part it needs to start, which it names itself (vite.config.ts). The connection can drop
 *  before they've all come, or another deploy can take them away. Then the page before still opens. */
const keepWhole = async (response, start) => {
  const text = await response.clone().text()
  const parts = partsIn(text)
  if (!parts.length) throw new Error('This isn’t achat') // such as a page for signing in to a wifi
  beingKept++
  try {
    await tidying
    if (start >= newestNoted) {
      newestNoted = start
      await (await caches.open(CACHE)).put(NEWEST, response.clone())
    }
    // All of them, also after one has failed: what still comes in needs the browser to wait for it.
    const failed = (await Promise.allSettled(parts.map(keepPart))).find(({status}) => status === 'rejected')
    if (failed) throw failed.reason
    const cache = await caches.open(CACHE)
    const before = await keptText('/')
    if (start < newestKept) return
    // Or it's what is out since an engine was taken back. What the server answers now is.
    if (mayBeOlder(text, start)) return await keepWhole(await download('/', {cache: 'no-store'}), ++starts)
    newestKept = start
    if (before && !before.includes(entryIn(text)) && ran.entry !== entryIn(text)) await cache.put(BEFORE, new Response(before)).catch(() => {})
    await cache.put('/', response)
    void tell({here: entryIn(text)})
  } finally {
    beingKept--
  }
}
/** Counted, because an older version can be complete only after a newer one, or its page can come only then. */
let [starts, newestNoted, newestKept] = [0, 0, 0]
/** The version that ran last, and what had been counted by then. */
let ran = {}
/** Whether this page, which was on its way when that version started, has an engine that may be older. */
const mayBeOlder = (text, start) => ran.engine && start <= ran.starts && metaIn(text, 'engine') !== ran.engine && !olderIn(text).has(ran.engine)

/** Every file that `text` names, and those that these name in turn, as far as they're here. */
const namedIn = async (text, paths = new Set()) => {
  for (const [, name] of text.matchAll(/(?:\/assets|\.)\/([\w.-]+\.(?:js|css|wasm))/g)) {
    const path = `/assets/${name}`
    if (paths.has(path)) continue
    paths.add(path)
    if (name.endsWith('.js')) await namedIn(await keptText(path), paths)
  }
  return paths
}
/** How many versions are on their way here, and the deleting that they have to wait for. */
let [beingKept, tidying] = [0, Promise.resolve()]
/** Deletes the files that none of these needs: what runs from `entry`, the page that `read` brings, and the newest one. Nothing
 *  if `read` brings no page of achat. Whoever keeps a version waits for it, so `read` mustn't wait for the server. */
const keepOnly = (entry, read) => (tidying = tidying.then(async () => {
  const text = await read()
  if (!entryIn(text)) return
  const cache = await caches.open(CACHE)
  const named = await namedIn(entry + text + await keptText(NEWEST))
  const old = (await cache.keys()).map(({url}) => new URL(url).pathname).filter(path => path.startsWith('/assets/') && !named.has(path))
  await Promise.all(old.map(path => cache.delete(path)))
  old.forEach(path => sound.delete(path))
  hasMadeRoom ||= old.some(engineIn)
}).catch(error => console.warn('Older versions are still here', error)))
const partsIn = text => text.match(/\/assets\/[^"\s]+/g) ?? []
const engineIn = text => /\/assets\/sable_wasm_bg-[\w-]+\.wasm/.exec(text)?.[0]
const entryIn = text => /<script type="module"[^>]* src="([^"]+)"/.exec(text)?.[1]
const metaIn = (text, name) => new RegExp(`<meta name="${name}" content="([^"]*)"`).exec(text)?.[1] ?? ''
/** The engines before the one of this page, and until when each may still open (engine/README.md). */
const olderIn = text => new Map(metaIn(text, 'older-engines').split(' ').filter(Boolean).map(each => each.split('=')))
/** Whether the version that's kept opens although there's a newer one, because that has another engine, which isn't here
 *  yet. For how long, the newer one says, which comes from the server: an extension can have written the other. */
const mayRunOn = async (kept, newer) => {
  const [old, next] = await Promise.all([kept, newer].map(page => page.clone().text()))
  if (!(Date.now() < Date.parse(olderIn(next).get(metaIn(old, 'engine'))))) return false
  return !await isSound(engineIn(next)) && await canStart(old)
}
const canStart = async text => (await Promise.all(partsIn(text).map(isSound))).every(Boolean)
/** achat runs, from the script at `entry` and with this engine. */
const settle = async (entry, engine) => {
  ran = {entry, engine, starts}
  const cache = await caches.open(CACHE)
  const [kept, newest] = await Promise.all(['/', NEWEST].map(keptText))
  /** The page that runs, unless it's the one that's kept. */
  let own = newest.includes(entry) ? await keptPage(NEWEST) : null
  const isAnother = kept && metaIn(kept, 'engine') !== engine
  // An older version mustn't open what a newer engine has written. Until the new one is kept, none does. The kept one is
  // newer if it knows this engine, if it took this version's place, or if this version is from before they named engines.
  const isNewer = async () => !engine || olderIn(kept).has(engine) || (await keptText(BEFORE)).includes(entry)
  if (!own && !kept.includes(entry)) {
    // Before the server is asked: the browser can stop this while it waits for that.
    if (isAnother && !await isNewer()) await cache.delete('/')
    // It didn't come through here, as on the very first visit or when somebody reloads past us, or it couldn't be noted.
    const page = await download('/', {cache: 'no-cache'}).catch(() => null)
    if ((await page?.clone().text().catch(() => ''))?.includes(entry)) own = page // it can break off, too
    // Or a newer one came while this one was starting, and nobody heard.
    else if (kept && kept === newest) void tell({here: entryIn(kept)})
  }
  // From now on, the version before this one starts only if it came back, and then this one isn't newer any more.
  if (own || kept.includes(entry)) await cache.delete(BEFORE)
  // Or a newer engine was taken back, and what's out now has no room beside it. Not before that can take its place at once.
  const makesWay = async () => {
    const lacksRoom = async part => !await isHere(part) && await hadNoRoom(part)
    const lacking = await Promise.all(own ? partsIn(await own.clone().text()).map(lacksRoom) : [])
    return lacking.some(Boolean) && !beingKept
  }
  // Looks no further for an older one: the browser can stop this at any time, and then that would open.
  if (isAnother && (!await isNewer() || await makesWay())) await cache.delete('/')
  if (!(await keptPage())) {
    const next = own ?? await download('/', {cache: 'no-cache'})
    const text = await next.clone().text()
    // Older ones don't open any more, and a device can have no room for two engines.
    const start = ++starts // for both tries, or the second one would count as newer than what has run meanwhile
    const keep = async () => {
      if (!beingKept) await keepOnly(entry, () => text)
      await keepWhole(next.clone(), start)
    }
    await keep().catch(async error => {
      if (error.name !== 'QuotaExceededError' || await keptPage()) throw error
      await keep() // it had to wait for what was being kept, before it could make room
    })
  }
  if (beingKept) return // it may need what would be deleted
  await keepOnly(entry, async () => {
    const text = await keptText('/')
    return text.includes(entry) ? text : ''
  })
}

const page = event => {
  const fresh = download(event.request)
  const isApp = new URL(event.request.url).pathname === '/'
  if (isApp) {
    visit()
    const start = ++starts
    event.waitUntil(whileItComes(fresh.then(async response => response.ok && keepWhole(response.clone(), start)).catch(error => console.warn('This version isn’t kept', error))))
  }
  const kept = keptPage()
  const works = fresh.then(async response => {
    const before = await kept
    if (response.status >= 500) return before ?? response
    // If the new page breaks off, there's only the one before.
    if (!isApp || !before || !await mayRunOn(before, response).catch(() => true)) return response
    return new Response(before.body, {headers: {...HEADERS, 'Content-Security-Policy': response.headers.get('Content-Security-Policy')}})
  }, async error => {
    const instead = await kept
    if (instead) return instead
    throw error
  })
  const slow = new Promise(resolve => setTimeout(resolve, NETWORK_WAIT_MS)).then(async () => {
    const before = await kept
    return before && await canStart(await before.clone().text()) ? before : works
  })
  return answerWhileItComes(Promise.race([works, slow]), () => keptPage())
}

/** For the page (src/app/updates.ts): `{here}` with the script of a version that's all here now, that there's no room for
 *  one, or that a part is missing. That's told from here because this sees every part that's asked for, also those that a package or
 *  a worker loads by itself. */
const tell = async news => (await self.clients.matchAll({type: 'window'})).forEach(open => open.postMessage(news))

/** What is on its way, because a page asks for the parts that are being kept for it at the same time. */
const coming = new Map()
/** Of these, one from an earlier visit that hasn't brought anything for so long may never end. Whoever waits for one of this
 *  visit asks again by coming back. */
const STALLED_MS = 3000
let visits = 0
const visit = () => {
  visits++
  sound.clear()
}
const follow = async ({body}, heard) => {
  const reader = body?.getReader()
  for (let piece; reader && !(piece = await reader.read()).done;) heard(piece.value.byteLength)
}
/** By path, what's being stored. The next one waits for it, because each looks first at what's here. */
const storing = new Map()
/** Never over what's here: when a file is written over while somebody reads it, WebKit's process for the storage and the
 *  network ends, and the page never changes again. Deleting it first does no harm. */
const store = async (path, response, size) => {
  sound.delete(path)
  const here = await sizeKept(path)
  // From another download, which has ended meanwhile. One of them can have ended too early without an error.
  if (here && here >= size) return
  const cache = await caches.open(CACHE)
  if (here) await cache.delete(path)
  await cache.put(path, response.clone()).catch(async error => {
    if (error.name === 'QuotaExceededError') await noteNoRoom(path)
    throw error
  }).finally(() => sound.delete(path))
}
/** From the server, and onto this device. `kept` is for who relies on that. */
const load = path => {
  const known = coming.get(path)
  if (known && (known.visit === visits || Date.now() - known.heardAt <= STALLED_MS)) return known
  // Past the browser's own cache, which can hold achat's page under a file's name from the time when the server
  // answered with that for what a deploy took away. Kept here, it would break the file for good.
  const both = {visit: visits, heardAt: Date.now()}
  const answer = download(path, {cache: 'no-cache'}, () => { both.heardAt = Date.now() })
  const kept = answer.then(async response => {
    // What may still be here is broken. Until the new one has come, who asks for it has to get that from the server.
    // Unless an earlier download has ended after all: this one can still break off.
    sound.delete(path)
    if (!await isSound(path)) await (await caches.open(CACHE)).delete(path)
    const isPage = response.headers.get('content-type')?.startsWith('text/html')
    if (isPage || !response.ok) throw Object.assign(new Error(`${path} isn’t there`), {isMissing: isPage || response.status === 404})
    const size = await sizeOf(response.clone())
    while (storing.has(path)) await Promise.allSettled([storing.get(path)])
    const stored = store(path, response, size)
    storing.set(path, stored)
    await stored.finally(() => storing.delete(path))
  })
  Object.assign(both, {answer, kept})
  coming.set(path, both)
  kept.catch(() => {}).finally(() => coming.get(path) === both && coming.delete(path))
  return both
}

/** One more with each piece that any download brings. */
let pieces = 0
/** All that comes from achat's server for opening achat comes through here, or `untilQuiet` wouldn't know of it. */
const download = async (request, options, heard = () => {}) => {
  const hear = () => {
    heard()
    pieces++
  }
  const response = await fetch(request, options)
  hear()
  follow(response.clone(), hear).catch(() => {}) // whoever waits for the answer hears that it broke off
  return response
}
/** So often is looked, and after so many looks in a row without a piece nothing more is expected. Looks, not time: while the device sleeps there are none. */
const [LOOK_MS, QUIET_LOOKS] = [10_000, 6]
const untilQuiet = async () => {
  for (let [quiet, before] = [0, pieces]; quiet < QUIET_LOOKS; before = pieces) {
    await new Promise(resolve => setTimeout(resolve, LOOK_MS))
    quiet = pieces === before ? quiet + 1 : 0
  }
  // Whoever asks for one of these from now on asks the server, also in the same visit: a page that didn't get a file tries again.
  for (const [path, {heardAt}] of coming) if (Date.now() - heardAt > LOOK_MS * (QUIET_LOOKS - 1)) coming.delete(path)
}
/** For all that waits for downloads, or one that never ends would keep a newer service worker away (rule 11). This stops none of them. */
const whileItComes = work => Promise.race([work, untilQuiet()])
/** The same for an answer that a page waits for, which has to be one: else what `instead` finds by then. */
const answerWhileItComes = async (work, instead) => {
  const answer = await whileItComes(work) ?? await instead?.()
  if (!answer) throw new TypeError('Nothing has come for a minute')
  return answer
}

const sizeOf = async answer => {
  let size = 0
  await follow(answer, bytes => { size += bytes })
  return size
}
/** How much of each part is here, looked at once per visit. Nothing if it can't be read to its end. */
const sound = new Map()
const sizeKept = path => {
  const known = sound.get(path)
  if (known) return known
  const looked = keptPart(path).then(part => sizeOf(part ?? {})).catch(() => 0)
  sound.set(path, looked)
  return looked
}
const isSound = async path => await sizeKept(path) > 0
const keepPart = async path => {
  if (await isSound(path)) return
  // One that's there but broken did fit.
  if (!hasMadeRoom && !await isHere(path) && await hadNoRoom(path)) throw new DOMException(`There was no room for ${path}`, 'QuotaExceededError')
  await load(path).kept
}

/** What didn't fit on this device, and when that was. It isn't loaded again just to be kept until a day has passed. Also
 *  remembered here, because there can be no room for the note either. */
const NO_ROOM = '/no-room'
const noRoom = new Map()
/** An engine was deleted since something didn't fit. Then it may now. */
let hasMadeRoom = false
const DAY_MS = 24 * 60 * 60_000
const hadNoRoom = async path => {
  const noted = await caches.open(CACHE).then(cache => cache.match(NO_ROOM)).then(note => note?.json()).catch(() => null)
  return Date.now() - Math.max(noRoom.get(path) ?? 0, Number(noted?.[path]) || 0) < DAY_MS
}
const noteNoRoom = async path => {
  const isNews = !await hadNoRoom(path)
  hasMadeRoom = false
  noRoom.set(path, Date.now())
  await caches.open(CACHE).then(cache => cache.put(NO_ROOM, new Response(JSON.stringify(Object.fromEntries(noRoom))))).catch(() => {})
  if (isNews) void tell('no-room')
}

/** For a page that has been open for long: gets the newest version onto this device, and says when it's here. */
const keepNewest = async () => {
  visit()
  const response = await download('/', {cache: 'no-store'})
  const copy = response.clone()
  await keepWhole(response, ++starts).catch(async error => {
    console.warn('The newest version isn’t kept', error)
    const kept = await keptPage()
    // Then it has to be loaded while somebody waits. Unless the one before would only open again.
    if (!kept || !await mayRunOn(kept, copy)) await tell({here: entryIn(await copy.text())})
  })
}

/** Only for what a page asks for. It answers with 'keep-newest', so saying it of a part of the newest version would never end. */
const tellIfMissing = async ({isMissing}) => { if (isMissing) await tell('part-missing') }
const asset = async (event, path) => {
  const part = await keptPart(path)
  if (part) {
    event.waitUntil(whileItComes(keepPart(path).catch(tellIfMissing))) // reads another copy, and loads it anew if that's broken
    return part
  }
  const {answer, kept} = load(path)
  event.waitUntil(whileItComes(kept.catch(tellIfMissing)))
  return (await answerWhileItComes(answer)).clone()
}

/** What helps when achat's own script doesn't start (public/start.js). Its address never changes, so what's kept of it is only for when the server can't say. */
const HELP = '/start.js'
const isHelp = ({ok, headers}) => ok && !headers.get('content-type')?.startsWith('text/html') // as a page for signing in to a wifi
let keepingHelp = Promise.resolve()
const keepHelp = async response => {
  const text = await response.text()
  // One after the other, or two would write it over (rule 10).
  await (keepingHelp = keepingHelp.then(async () => {
    if (await keptText(HELP) === text) return
    const cache = await caches.open(CACHE)
    await cache.delete(HELP)
    await cache.put(HELP, new Response(text, {headers: {'Content-Type': 'text/javascript'}}))
  }).catch(() => {}))
}
const help = event => {
  const fresh = download(event.request).then(response => {
    if (isHelp(response)) return response
    throw new TypeError('That isn’t what helps')
  })
  event.waitUntil(whileItComes(fresh.then(response => keepHelp(response.clone())).catch(() => {})))
  const kept = async () => await keptPart(HELP) ?? fresh
  const slow = new Promise(resolve => setTimeout(resolve, NETWORK_WAIT_MS)).then(kept)
  return answerWhileItComes(Promise.race([fresh.catch(kept), slow]))
}

// What another app shares with achat (`share_target` in the manifest). It stays on the device: it
// waits here until the person picks a conversation for it (src/features/shareTarget/shared.ts).
// Any website can post here too, so nothing may be sent without asking.
const SHARED = 'achat-shared-v1'

const keepShared = async request => {
  const screen = `${self.location.origin}/#/screen/share`
  try {
    // Beside earlier ones, which may be all there is of something.
    await (await caches.open(SHARED)).put(`/share/${Date.now()}`, new Response(await request.formData()))
    return Response.redirect(screen, 303)
  } catch (error) {
    console.warn('What was shared couldn’t be kept', error)
    return Response.redirect(`${screen}/not-kept`, 303)
  }
}

// Extensions of rooms that the person turned on (src/app/extensions/approvals.ts). The address ends with
// the hash of the code. Nothing else may be answered here: not the network, not the app's page.
const EXTENSIONS = 'achat-extensions-v1'

/** For the page to load as a script. In a window or frame it can do nothing, and ask for nothing (`HEADERS`). */
const NOT_A_PAGE = {...HEADERS, 'Content-Type': 'text/javascript', 'Content-Security-Policy': "default-src 'none'; form-action 'none'; frame-ancestors 'none'; base-uri 'none'; sandbox", 'Cross-Origin-Opener-Policy': 'same-origin'}
const extension = async pathname => {
  const code = await (await (await caches.open(EXTENSIONS)).match(pathname))?.arrayBuffer()
  const hash = code && [...new Uint8Array(await crypto.subtle.digest('SHA-256', code))].map(byte => byte.toString(16).padStart(2, '0')).join('')
  return hash && pathname.endsWith(`/${hash}.js`)
    ? new Response(code, {headers: NOT_A_PAGE})
    : new Response(null, {status: 404, headers: NOT_A_PAGE})
}

self.addEventListener('fetch', event => {
  const {request} = event
  const url = new URL(request.url)
  if (request.method === 'POST' && url.origin === self.location.origin && url.pathname === '/share') return event.respondWith(keepShared(request))
  if (request.method !== 'GET' || url.origin !== self.location.origin || url.pathname.startsWith('/push/')) return
  if (url.pathname.startsWith('/extension/')) event.respondWith(extension(url.pathname))
  else if (request.mode === 'navigate') event.respondWith(page(event))
  else if (url.pathname.startsWith('/assets/')) event.respondWith(asset(event, url.pathname))
  else if (url.pathname === HELP) event.respondWith(help(event))
})

// Push. iOS takes the subscription away from an app that receives a push without showing a
// notification, so every push shows one, whatever is in it and whatever else fails.
//
// Three kinds arrive: new messages (worker/matrixPush.ts), reminders (worker/reminders.ts) and the
// delivery test's pings (docs/notification-test.md). The test's reports of what arrived are
// stored first and deleted once the server has them, so none is lost offline.
const REPORTS = 'achat-push-reports-v1'

/** For every notification. Android draws `badge` small and in one colour, from its transparency alone, and
 *  shows a bell for an installed app without it. Not by their addresses: Chrome shows a notification only once it has its pictures. On a
 *  bad connection it waits 90 seconds for them, and keeps the pushes that come meanwhile only in its memory. */
const LOOK = self.pictures

/** The service worker can't send anything: encrypting takes the engine. So this opens the app. iPhones and iPads show no buttons. */
const REPLY = {action: 'reply', title: 'Reply'}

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
      method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({...report, reportedAt: Date.now()}), signal: AbortSignal.timeout(15_000),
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
const stored = async (cache, path, key) => (await self.notes.within(READ_MS, self.notes.read(cache, path)))?.[key]
/** Holds what the app writes for notifications (src/features/messagePush.ts) and the notes about them (public/sw/kept.js). Signing out empties it. */
const openKept = () => self.keptForNotifications.open()

/** The room's picture, if the app has left one (src/features/notificationPictures.ts). */
const lookIn = async roomId => {
  const icon = await stored(openKept(), `/picture/${encodeURIComponent(roomId)}`, 'icon')
  return typeof icon === 'string' && icon.startsWith('data:image/') ? {...LOOK, icon} : LOOK
}

/** The address that the system itself opens after a tap. Only on iPhones and iPads, where `notificationclick` often doesn't come
 *  (https://bugs.webkit.org/show_bug.cgi?id=268797): with an address it never does, and other devices need tap.js.
 *  None without a room, because that would lead away from what's open. Others chose the ids, and one that can't be in an address must
 *  not keep a message from being shown. */
const addressFor = ({roomId, eventId, threadId, arrived}, {opensAddress}) => {
  if (!roomId || !opensAddress) return {}
  try {
    return {navigate: self.location.origin + leadTo({roomId, eventId, threadId, arrived}).address}
  } catch {
    return {}
  }
}

/** What the app left here about a reminder (src/features/reminderPush.ts): only this device knows it. Versions before this left it in the browser's cache. */
const placeOfReminder = async id => {
  const look = () => stored(openKept(), '/reminders', id)
  // Twice: the storage may only just be waking up.
  return await look() ?? await look() ?? await stored(caches.open('achat-reminders-v1'), '/reminders', id) ?? {}
}
/** Who wrote its message and what, unless the engine has heard that it was deleted. Undefined if this device doesn't know, or not surely enough. */
const wordsOfReminder = async (id, place, onlyCertain) => {
  const isDeleted = self.notes.within(READ_MS, self.wasDeleted(place))
  const said = await stored(openKept(), '/reminded', id)
  const [who, text] = [self.words.nameOf(said?.who), self.words.oneLine(said?.text)]
  return who && text && !(onlyCertain && said.isUnsure) && !await isDeleted ? {who, text} : undefined
}
const handleReminder = async ({id}) => {
  const {words} = self
  const until = Date.now() + STORAGE_MS
  const {roomName, roomId, eventId} = await placeOfReminder(id)
  const known = await surelyKnownOf(roomId, until)
  const {room, show, onlyCertain} = known
  // A reminder has the room's name whatever the person chose for messages, but not if an extension hides it. Nobody knows that once
  // notifications are off, and one can still be on its way then.
  const where = isOpen(show && leastOf('name', room.look?.show)) ? words.oneLine(room.look?.title) || words.oneLine(roomName) : undefined
  // Without its place, nobody could tell whether it was deleted.
  const said = show === 'message' && roomId && eventId ? await wordsOfReminder(id, {roomId, eventId}, onlyCertain) : undefined
  // In a group, anyone can take the group's name.
  const saysWho = title => !!room.person && words.nameOf(title) === said.who
  const saying = said
    ? {title: ['Reminder', where].filter(Boolean).join(': '), body: words.toBody([said], !saysWho(where)).body}
    : {title: where || 'achat', body: 'Reminder about a message'}
  const [tag, data] = [`reminder:${id}`, {roomId, eventId, ...(said && {show, onlyCertain})}]
  const options = {body: saying.body, ...(isOpen(show) ? await lookIn(roomId) : LOOK), tag, renotify: true, data, ...addressFor({roomId, eventId}, known)}
  const showIt = how => self.onScreen.show(saying.title, {...options, ...how})
  const before = lastWithTag.get(tag)
  await showIt()
  await ifForgotten(tag, before, showIt)
  if (said) await checkAgain(tag, data)
}

const READ_MS = 1000
const pause = ms => new Promise(resolve => setTimeout(resolve, ms))
const openWindows = () => self.notes.openWindows()
/** Whether something is in one of these places. Without a `threadId` it can be anywhere in its room. */
const isIn = ({roomId, threadId}, places) => places.some(place => place.roomId === roomId && (threadId === undefined || threadId === place.threadId))
/** The same for a push. One with only ids, as where the person wants to see that something came and no more, doesn't say in which thread it is. Nor
 *  does one about a reaction, but that's taken for seen with anything of its room. */
const isPushIn = async (push, places) => {
  if (push.threadId !== undefined || isReaction(push) || !isIn(push, places)) return isIn(push, places)
  const threadId = await self.threadOf(push)
  return threadId !== undefined && isIn({...push, threadId}, places)
}

const isReaction = ({event}) => event?.type === 'm.reaction'
/** A bridge can send many at once, each for another room. */
const isInvitation = ({event}) => event?.type === 'm.room.member'
/** The message that somebody reacted to. Undefined if they didn't say. */
const reactedTo = ({event: {content}}) => {
  const about = content?.['m.relates_to']?.event_id
  return typeof about === 'string' && about ? about : undefined
}
/** That message, in a few words, if it's this person's own. Whoever reacts can name any message, and say that it's anybody's. Empty if there's
 *  nothing to say of it, such as once it was deleted. Undefined, after a second at most, if this device can't tell. */
const readReactedTo = (push, encrypted) => {
  const look = async () => {
    const [me, eventId] = [await stored(openKept(), '/me', 'id'), reactedTo(push)]
    const message = me && eventId && await self.keptMessage({roomId: push.roomId, eventId, sender: me, mayBePlain: encrypted === false})
    return message ? self.words.quote(message) : undefined
  }
  return Promise.race([look(), pause(READ_MS)])
}

/** What a message says, and whether it mentions this person. An answer to them counts as that, too. */
const toldOf = async (type, content) => {
  const me = await stored(openKept(), '/me', 'id')
  const mentioned = content?.['m.mentions']?.user_ids
  return {text: self.words.describe(type, content), isForMe: type !== 'm.room.member' && Array.isArray(mentioned) && mentioned.includes(me)}
}
/** What can be told of a message, as `told`. That's undefined, after a second at most, if it's nothing or must not be shown. Without a
 *  text, there's also `why` (public/sw/texts.js), and perhaps `soon`, for what turns out about that: the text may come after all, `later`
 *  by so many milliseconds, because an open achat gets the key, or because this does while achat is closed (`isFetching`). */
const readMessage = async ({roomId, sender, event: {type, content} = {}}, {encrypted, onlyCertain}) => {
  if (!type) return {why: sender ? 'left out' : 'only ids'}
  // achat itself warns about a message that should have been encrypted. A notification has no place for
  // that, so the room must be known not to be. Invitations never are encrypted.
  if (type !== 'm.room.encrypted') {
    if (encrypted === false || type === 'm.room.member') return {told: await toldOf(type, content), why: 'no words'}
    return {why: 'not encrypted'}
  }
  const from = Date.now()
  let [found, looked, isRunning, tooLate] = [{}, undefined, false, false]
  const look = async (say = () => {}) => {
    const message = await self.decryptMessage({roomId, sender: sender?.id, onlyCertain, content}, say)
    if (!message) return message
    say()
    const told = await toldOfEncrypted(message, content)
    if (!told.text) say('no words')
    return told
  }
  const read = async () => {
    isRunning = (await openWindows()).length > 0
    for (;;) {
      const told = await look((why, error, doubt) => { found = {...(why && {why}), ...(error && {error}), ...(doubt && {doubt})} })
      looked ??= Date.now() - from
      if (told || told === null || !isRunning || tooLate) return told ?? undefined
      await pause(100) // an open achat may be getting the key just now
    }
  }
  const reading = read().then(told => ({told}), error => {
    console.warn('A message couldn’t be read', error)
    return {why: 'error', error: error?.name}
  })
  const done = await Promise.race([reading, pause(READ_MS)])
  tooLate = true
  const outcome = {why: 'slow', ...found, ...done, looked}
  if (outcome.told?.text || outcome.why === 'no words') return outcome
  const inTime = work => Promise.race([work, pause(GIVE_UP_MS)]).then(more => more ?? {}, () => ({}))
  const fetching = (besideEngine = false) => lateText({read: done ?? reading, why: () => found.why, look, from, roomId, sender, onlyCertain, content, besideEngine})
  if (isRunning) return {...outcome, soon: inTime(openText({fetching, look, from, roomId}))}
  return {...outcome, isFetching: true, soon: inTime(fetching().then(more => ({...found, looked, ...more})))}
}
/** While achat is open: its engine gets the key. If it doesn't soon, it may be asleep, and then this tries, too, if it may use the login. */
const openText = async ({fetching, look, from, roomId}) => {
  if (!canChangeQuietly()) return untilReadable(look, from, from + FOLLOW_MS, roomId) // or the text couldn't be put in
  const soon = await untilReadable(look, from, from + PATIENT_MS, roomId)
  if (soon.later !== null) return soon
  const looking = untilReadable(look, from, from + FOLLOW_MS, roomId)
  if (await self.openPlaces()) return looking // somebody is there, so it isn't asleep
  let fetched
  const asking = fetching(true).then(more => {
    fetched = more.fetched
    return more
  })
  const withText = [looking, asking].map(async one => {
    const more = await one
    if (!more.told) throw new Error('no text')
    return {fetched, ...more}
  })
  return Promise.any(withText).catch(async () => ({...await looking, fetched}))
}
/** While achat is closed: what the first look finds, if that's slow, and otherwise with the key from the server (public/sw/fetchKey.js). */
const lateText = async ({read, why, look, from, roomId, sender, onlyCertain, content, besideEngine}) => {
  const {told, ...failure} = await read
  if (told?.text) return {told, later: Date.now() - from}
  // Only for a key that isn't here. Of one whose sender isn't sure, the server has nothing better.
  if (failure.why || why() !== 'no key') return failure
  const {session, ...fetched} = await self.fetchKey({roomId, sessionId: content.session_id, sender: sender?.id, onlyCertain, canWait: canChangeQuietly(), besideEngine})
  const message = session && await self.openMessage(session, {roomId, ciphertext: content.ciphertext}).catch(() => undefined)
  // Without a key: achat may have opened meanwhile, and has it.
  const late = message ? await toldOfEncrypted(message, content) : session ? {} : await look().catch(() => undefined)
  return {...(late?.text && {told: late, later: Date.now() - from}), fetched: session && !late.text ? {...fetched, why: 'no words'} : fetched}
}
/** Of a message that was encrypted. Membership never is. */
const toldOfEncrypted = async ({type, content}, {'m.relates_to': relation}) =>
  (type === 'm.room.member' ? {} : toldOf(type, {...content, 'm.relates_to': relation}))
/** How long to go on looking in an open achat after the notification is there, and how often. */
const [FOLLOW_MS, AGAIN_MS] = [10_000, 500]
/** How long an open achat has to get a key itself. */
const PATIENT_MS = 3000
/** After that long nothing more comes of it: something hangs. */
const GIVE_UP_MS = 30_000
/** What a message says once an open achat has its key, and after how many milliseconds since `from`. Null if that's not until `end`,
 *  and nothing if nobody may look any more. */
const untilReadable = async (look, from, end, roomId) => {
  while (Date.now() < end) {
    await pause(AGAIN_MS)
    const {show, isUnsure} = await knownOf(roomId)
    if (show !== 'message' && !isUnsure) return {} // signed out, or chose to see less
    // Also after an error, or while nobody knows yet whose key it is: that can come a moment after the key.
    const told = await look().catch(() => null)
    if (told?.text) return {told, later: Date.now() - from}
  }
  return {later: null}
}

/** One notification for each thread, and one for what's said in the room itself. The room's id alone is for
 *  a message that may be in either. src/features/messagePush.ts takes them down by these. */
const tagOf = (roomId, threadId) => (threadId === undefined ? roomId : `${roomId} ${threadId ?? 'room'}`)
/** One for each message that somebody reacted to. */
const reactionTag = (roomId, about) => [roomId, 'reactions', ...(about ? [about] : [])].join(' ')

let turn = Promise.resolve()
/** One at a time and in the order they came, because each adds to what the last one shows. One that
 *  gets stuck or fails doesn't hold up the next. */
const inTurn = show => (turn = Promise.race([turn, pause(2 * READ_MS + (canChangeQuietly() ? 0 : PATIENCE_MS))]).then(show, show))

/** Goes up whenever the browser is given a notification or one is taken down, so that whoever has looked at what's there knows to look again. */
let given = 0
/** The same for each tag alone. */
const lastWithTag = new Map()
/** By tag, what the last one says until it shows. */
const onItsWay = new Map()
/** After a sound or a buzz for a room, what else comes in it or its threads makes none for this long. Counted from
 *  that sound, not from the last message, or a long conversation would never make another. */
const QUIET_MS = 60_000
/** So long after a push an achat that's in use may not have heard of what it's about: what isn't new there by then was seen, or taken back. */
const HEARS_MS = 10_000 // as in src/features/messagePush.ts
const hasJustCome = ({cameAt}) => {
  const ago = Date.now() - cameAt
  return ago >= 0 && ago < HEARS_MS // the clock can be set back
}
/** How many messages a notification knows to be in it. */
const REMEMBERED = 50
/** How long a push waits for the storage in all, and the least for each look, however late it is. Safari gives a push 10 seconds. */
const [STORAGE_MS, LEAST_MS] = [5000, 300]

/** Whether it may say where something was said. */
const isOpen = show => show === 'message' || show === 'name'
/** From the least on. */
const SAYS = ['nothing', 'name', 'message']
/** What to show of a room: what the person chose, or less if an extension says so. What it doesn't know counts as the least. */
const leastOf = (show, most) =>
  (show === undefined || most === undefined || most === null ? show : SAYS[Math.max(0, Math.min(...[show, most].map(one => SAYS.indexOf(one))))])
/** What's known of a room, and what to show of it by what the person chose. No `show` after signing out, or once notifications are off, and
 *  also if it `isUnsure`, because it couldn't be read. `look` is how the person's own extensions want it (src/features/notificationLooks.ts).
 *  It's only data, which the app left here: whatever is wrong with it, achat's own notification comes. It takes until that time at most, or a
 *  moment if that's past. */
const knownOf = async (roomId, until = NaN) => {
  const known = await self.notes.within(Math.max(LEAST_MS, until - Date.now()) || GIVE_UP_MS, self.keptForNotifications.known(), null)
  const all = (known ?? []).map(({chosen, rooms}) => ({...chosen, room: rooms[roomId] ?? {}}))
  const [show, ...others] = all.map(({show, room}) => leastOf(show, room.look?.show))
  return {
    room: (all.find(({room}) => room.name !== undefined) ?? all[0])?.room ?? {}, show: others.reduce(leastOf, show), isUnsure: !known,
    opensAddress: all[0]?.opensAddress, onlyCertain: all.some(({onlyCertain}) => onlyCertain === true),
  }
}

/** The same, looked at twice: the storage may only just be waking up. */
const surelyKnownOf = async (roomId, until) => {
  const known = await knownOf(roomId, until)
  return known.isUnsure ? knownOf(roomId, until) : known
}

/** What a notification says, by its data: as many of its messages as aren't read yet, and how many there are, unless all can be seen. */
const sayingOf = ({heading, titled, lines, count, show, had, mentionedAt, reactions, about}) => {
  const {newest, toBody, reactedWith} = self.words
  if (reactions) return {title: heading, body: [reactedWith(reactions, titled), about].filter(Boolean).join('\n')}
  const unread = newest(lines, count)
  const {body, shown} = toBody(unread, unread.some(({who}) => who !== titled), mentionedAt > had - count ? ['You were mentioned'] : [])
  return {title: isOpen(show) && count > (self.onScreen.opensUp ? Math.max(shown, 1) : 1) ? `${heading} (${count})` : heading, body}
}

/** How many are unread where a notification is about, and which messages that includes, by what the app kept of its room (`KnownCounts` in
 *  src/features/messagePush.ts). Another version of achat may have kept something else, and that must not keep a message from being shown. */
const knownIn = (counts, threadId) => {
  const known = threadId === undefined ? counts?.all : threadId === null ? counts?.room : counts?.threads?.[threadId]
  return Array.isArray(known?.heard) ? known : {heard: []}
}
/** How many messages of a notification aren't read. The app's number can lack its newest one, or include others whose own push comes yet:
 *  then it's only good for lowering, or for nothing, unless it `isSure` to have heard of all. */
const unreadOf = ({count, had, arrived}, {left, heard}, isSure = false) => {
  if (!(left > 0)) return count
  if (heard.at(-1) === arrived) return Math.min(left, had)
  return isSure || heard.includes(arrived) ? Math.min(left, count) : count
}

/** Who did something, where, and whether the title already says who. */
const placeOf = ({sender, ...push}, {room, show}) => {
  const {words} = self
  const who = isOpen(show) ? words.nameOf(sender?.name) || words.nameOf(sender?.id) : ''
  const roomName = isOpen(show) ? words.oneLine(room.look?.title) || (room.name ?? words.oneLine(push.room)) : ''
  // A direct chat is usually called what the other person is. The name alone doesn't show that: in a
  // group anyone can take the group's, and then write "Ann: I quit".
  return {who, where: roomName || who, titleSaysWho: !roomName || (sender?.id === room.person && words.nameOf(roomName) === who)}
}

/** The data of a notification with one more reaction in it than `last`. `about` is the message, if that may be shown and is known. */
const composeReaction = (push, {room, told: about, show = 'nothing', last}) => {
  const {roomId, eventId, sender, event: {content}} = push
  const {who, where, titleSaysWho} = placeOf(push, {room, show})
  const {reactions = [], ids = [], arrived, about: before} = last?.show === show ? last : {}
  const isRepeated = ids.includes(eventId)
  const mine = {id: isOpen(show) ? sender?.id : undefined, who, key: show === 'message' ? self.words.emoji(content?.['m.relates_to']?.key) : ''}
  return {
    isRepeated,
    data: {
      roomId, eventId: isOpen(show) ? reactedTo(push) : undefined, arrived: isRepeated ? arrived : eventId, ids: isRepeated ? ids : [...ids, eventId].slice(-REMEMBERED), show,
      reactions: isRepeated ? reactions : [...reactions, mine].slice(-REMEMBERED), about: show === 'message' ? about ?? before : undefined,
      heading: where || 'achat',
      /** Whom the title names. */
      titled: isOpen(show) && titleSaysWho ? sender?.id : null,
    },
  }
}

/** The data of a notification with one more message in it than `last`, that of the one it replaces. `told` is undefined if nothing can be. */
const compose = (push, {room, told, show = 'nothing', onlyCertain = false, last}) => {
  const {words} = self
  const {roomId, eventId} = push
  const threadId = isOpen(show) ? push.threadId : undefined
  const {who, where, titleSaysWho} = placeOf(push, {room, show})
  const {lines: earlier = [], arrived, ids = [arrived], had = earlier.reduce((sum, {count = 1}) => sum + count, 0), count = had, mentionedAt} = last?.show === show && (!onlyCertain || last.onlyCertain) ? last : {} // not with texts by the looser choice
  // The homeserver sends one again if it didn't hear that it arrived.
  const isRepeated = ids.includes(eventId)
  const {text, isForMe} = show === 'message' && who && told ? told : {}
  const lines = isRepeated ? earlier : words.addMessage(earlier, {who, text, id: show === 'message' ? eventId : undefined})
  const added = isRepeated || !words.isCounted(text) ? 0 : 1
  const newest = {had: had + added, count: count + added, arrived: isRepeated ? arrived : eventId}
  return {
    isRepeated,
    data: {
      roomId, threadId, arrived: newest.arrived, ids: isRepeated ? ids : [...ids, eventId].slice(-REMEMBERED), lines, show, ...(onlyCertain && {onlyCertain}),
      heading: threadId && where ? `Thread ${titleSaysWho ? 'with' : 'in'} ${where}` : where || 'achat',
      /** Whom the title names, so that the text needn't. */
      titled: titleSaysWho ? who : null,
      /** All messages that were ever in it, and how many of them aren't read. */
      had: newest.had, count: unreadOf(newest, knownIn(room.counts, threadId)),
      /** Which of them mentioned this person last. In a chat with one person each of their answers does. */
      mentionedAt: isForMe && added && push.sender?.id !== room.person ? newest.had : mentionedAt,
    },
  }
}

/** By tag, how many are on their way at once, the newest of them that's there already, and the message whose notification was taken down. */
const races = new Map()
/** What a notification that's there should say: an older one can have got over it, which isn't put right yet. */
const newestOf = one => one && (self.onScreen.isLeaving(one) ? one.data : races.get(one.tag)?.there?.data ?? one.data)
/** The last one with this tag. Safari keeps several, and lists them in any order. */
const lastWith = (tag, there) => there.filter(one => one.tag === tag).sort((one, other) => (one.data?.nth ?? 0) - (other.data?.nth ?? 0)).at(-1)
/** Takes down the notifications with this tag, or only those of the message that `arrived`. Safari keeps several with the same tag. */
const takeDown = async (tag, arrived) => {
  if (arrived && races.has(tag)) races.get(tag).over = arrived
  const before = given
  const these = (await self.registration.getNotifications({tag})).filter(({data}) => !arrived || data?.arrived === arrived)
  const canClose = await Promise.all(these.map(self.onScreen.canClose))
  // A newer one is about to take its place, unless the browser keeps both, as Safari does.
  if (arrived && canChangeQuietly() && onItsWay.has(tag) && onItsWay.get(tag).arrived !== arrived) return
  if (given !== before) return takeDown(tag, arrived) // One that came later didn't wait for this any more, and mustn't go in its place.
  await Promise.all(these.map((one, at) => inOrder(tag, async () => {
    const {gone} = await self.onScreen.takeDown(one, canClose[at]) ?? {}
    if (gone) goOnWith(gone)
  })))
}
/** Those that the app wants gone (`closeNotifications` in src/features/pushSubscription.ts). In turn, or one could be shown again just then. */
const takeDownAll = (which, onEach) => inTurn(async () => {
  for (const {tag, arrived} of which) {
    await takeDown(tag, arrived)
    onEach()
  }
})
/** Not once somebody has signed out, or chose to see less, or only texts that are certain, if it has one. What a reaction is about is always the
 *  person's own.
 *  Undefined if that can't be read now. */
const mayStillSay = async ({roomId, show, onlyCertain, reactions}) => {
  const now = await knownOf(roomId)
  return now.isUnsure ? undefined : SAYS.indexOf(now.show) >= SAYS.indexOf(show) && (show !== 'message' || !now.onlyCertain || !!onlyCertain || !!reactions)
}
/** When to look again whether one may stay, if nobody could tell. */
const LOOK_AGAIN_MS = [1000, 3000, 10_000, 30_000]
/** What was read right before it was shown counts until then. Goes on after the push. */
const lookAgain = (tag, data) => goOnWith((async () => {
  for (const ms of LOOK_AGAIN_MS) {
    await pause(ms)
    const may = await mayStillSay(data)
    if (may === false) return inTurn(() => takeDown(tag, data.arrived))
    if (may) return
  }
})())
/** For one that was just shown: takes it down if it says too much by now. */
const checkAgain = async (tag, data) => {
  const may = await mayStillSay(data)
  if (may === false) await takeDown(tag)
  if (may === undefined) lookAgain(tag, data)
}
/** After an older one has got over a newer one: it knows nothing of the messages since. */
const putRight = async (tag, race) => {
  const mayShow = await mayStillSay(race.there.data) !== false
  if (onItsWay.has(tag)) return // That one has them all.
  const {data, options} = race.there
  if (!mayShow || race.over === data.arrived) return takeDown(tag)
  await give(tag, data, {...options, renotify: false, silent: true})
  await checkAgain(tag, data)
}
/** Does something that changes what's there with this tag, and may say what that is then. A newer one stays, also if the browser is done with this
 *  one later. */
const inOrder = async (tag, act) => {
  const number = ++given
  lastWithTag.set(tag, number)
  const race = races.get(tag) ?? {running: 0, over: null} // not undefined, which is what a push without an id `arrived` as
  races.set(tag, race)
  race.running++
  try {
    const there = await act()
    if (race.there?.number > number) await putRight(tag, race)
    else if (there) {
      race.there = {number, ...there}
      if (race.over === there.data.arrived) await takeDown(tag, race.over) // while it was being shown
    }
  } finally {
    if (!--race.running) races.delete(tag)
  }
}
/** Shows one anew if the browser has forgotten it, unless something came after `number`, was taken down since or is on its way. Once is enough: it takes
 *  the place of what's on the screen by now, and that isn't forgotten. */
const ifForgotten = async (tag, number, showAgain) => {
  if (await self.onScreen.isForgotten(tag) && lastWithTag.get(tag) === number && !onItsWay.has(tag)) await showAgain({renotify: false, silent: true})
}
/** A newer one replaces the last with this tag. */
const give = async (tag, data, options) => {
  onItsWay.set(tag, data)
  const {title, body} = sayingOf(data)
  const race = races.get(tag)
  if (race && race.over === data.arrived) race.over = null // it's wanted again, such as with less in it
  let shownAt
  const show = how => inOrder(tag, async () => {
    await self.onScreen.show(title, {...options, ...how, body, tag, data})
    shownAt = ++given // whoever looked while it was being shown may not have seen it
    lastWithTag.set(tag, shownAt)
    return {data, options}
  })
  try {
    await show()
  } finally {
    if (onItsWay.get(tag) === data) onItsWay.delete(tag)
  }
  await ifForgotten(tag, shownAt, show) // only now, or an older one that gets over this one meanwhile would stay
}

/** The first notification with another number than it should have by what the app left, and what that is. Without those that were `done`, and
 *  those of what somebody is `reading` (a list, and one place or null from an older page): they're taken down any moment. */
const miscounted = async ({isSure, reading}, done) => {
  const places = [reading ?? []].flat()
  const coming = new Set(onItsWay.keys()) // which go by what the app left, too, and mustn't be replaced
  for (const one of await self.registration.getNotifications().catch(() => [])) {
    const [{tag}, data] = [one, newestOf(one)]
    if (!data?.had || done.has(tag) || coming.has(tag) || isIn(data, places)) continue
    const {room: {counts}, opensAddress} = await knownOf(data.roomId)
    const known = knownIn(counts, data.threadId)
    // Right after a start, the app hears of what's new in threads only one after the other.
    const count = unreadOf(data, known, isSure && data.threadId === null && !hasJustCome(data))
    // What says too much by now isn't shown again. The app takes it down, as it does with what was read.
    if (count !== data.count && await mayStillSay(data)) return {one, tag, data: {...data, count, isCorrected: true}, opensAddress}
  }
}
/** Corrects the numbers, because some were read elsewhere. */
const countAgain = told => inTurn(async () => {
  const done = new Set()
  for (;;) {
    const before = given
    const found = await miscounted(told, done)
    if (!found) return
    const {one, tag, data, opensAddress} = found
    const look = isOpen(data.show) ? await lookIn(data.roomId) : LOOK
    const [still] = await self.registration.getNotifications({tag})
    if (given !== before) continue // One that came later didn't wait for this any more.
    done.add(tag)
    if (newestOf(still)?.arrived !== data.arrived) continue // dismissed or read
    await give(tag, data, {...look, ...addressFor(data, {opensAddress}), renotify: false, silent: true, actions: (one.actions ?? []).map(({action, title}) => ({action, title}))})
    await checkAgain(tag, data)
  }
})

/** Whether a notification can change without being shown to everyone again. In Safari it can't. */
const canChangeQuietly = () => 'renotify' in (self.Notification?.prototype ?? {})
/** Where it can't, how long a notification waits for a key that's being fetched. All that come within a minute share that, because the
 *  browser delivers the next push only when this one is over. Safari gives each 10 seconds. */
const [PATIENCE_MS, RESTS_MS] = [2000, 60_000]
let patience = {from: -Infinity, left: 0}
const waitPatiently = async work => {
  const from = Date.now()
  if (Math.abs(from - patience.from) > RESTS_MS) patience = {from, left: PATIENCE_MS}
  const mine = patience
  const done = await Promise.race([work, pause(mine.left)])
  mine.left = Math.max(0, mine.left - Math.max(0, Date.now() - from)) // the clock can be set back
  return done
}

/** What goes on after a push is over. The browser doesn't deliver the next one before that, so nobody else's message may wait for it. A
 *  message to itself keeps the service worker awake meanwhile. */
const underway = new Set()
const goOnWith = work => {
  underway.add(work)
  void work.catch(() => {}).finally(() => underway.delete(work))
  self.registration.active?.postMessage('stay awake')
}

/** Several texts often come at once. Android drops changes of a notification that follow each other too quickly. */
const GATHER_MS = 250
/** By tag, the texts to be put in, by message. */
const gathered = new Map()
/** Puts the text of a message into the notification that came without it. Resolves to whether that's there now. */
const fillIn = async (push, {text, isForMe}, wasOnlyCertain) => {
  if (!self.words.isCounted(text)) return false // only calls, of which nothing would be shown
  const tag = tagOf(push.roomId, push.threadId)
  if (!gathered.has(tag)) {
    const texts = new Map()
    gathered.set(tag, {texts, filled: pause(GATHER_MS).then(() => inTurn(() => {
      gathered.delete(tag)
      return fillAll(tag, push, texts)
    }))})
  }
  const {texts, filled} = gathered.get(tag)
  texts.set(push.eventId, {text, isForMe: isForMe && push.sender?.id, wasOnlyCertain})
  const done = await Promise.race([filled, pause(GIVE_UP_MS)]).catch(error => console.warn('A text couldn’t be put in', error))
  return !!done?.has(push.eventId)
}
/** Resolves to the messages whose text is there now. */
const fillAll = async (tag, {roomId}, texts) => {
  for (;;) {
    const before = given
    const [known, look] = await Promise.all([surelyKnownOf(roomId), lookIn(roomId)])
    const {room, show, onlyCertain} = known
    if (show !== 'message') return new Set()
    const coming = onItsWay.get(tag)
    const [there] = await self.registration.getNotifications({tag}).catch(() => [])
    if (given !== before) continue // One that came later didn't wait for this any more, and must not be replaced.
    let data = coming ?? newestOf(there) // none once it was read, dismissed or taken down
    const done = new Set()
    for (const [id, {text, isForMe, wasOnlyCertain}] of data?.show === show && (!onlyCertain || data.onlyCertain) ? texts : []) {
      if (onlyCertain && !wasOnlyCertain) continue
      const filled = self.words.withText(data.lines ?? [], id, text)
      if (!filled) continue
      done.add(id)
      data = {...data, ...(!wasOnlyCertain && {onlyCertain: undefined}), lines: filled.lines, mentionedAt: isForMe && isForMe !== room.person ? Math.max(data.mentionedAt ?? 0, data.had - filled.after) : data.mentionedAt}
    }
    if (!done.size) return done
    await give(tag, data, {...look, ...addressFor(data, known), renotify: false, silent: true, actions: [REPLY]})
    const now = await knownOf(roomId)
    if (now.isUnsure) lookAgain(tag, data)
    if (now.isUnsure || (now.show === show && now.onlyCertain === onlyCertain)) return done
    await takeDown(tag) // signed out meanwhile, or chose to see less
    return new Set()
  }
}

const handleMessage = async push => {
  const {roomId, unread} = push
  const isAboutReaction = isReaction(push)
  /** What was chosen when the message was to be read. */
  const until = Date.now() + STORAGE_MS
  const asked = surelyKnownOf(roomId, until)
  const kept = asked.then(openKept) // by then the storage is awake
  kept.catch(() => {}) // whoever needs it finds out
  const noteShown = self.notePush(kept, push.sentAt)
  const noteText = isAboutReaction ? undefined : self.beginText(kept, push)
  const looked = asked.then(() => lookIn(roomId)).catch(() => LOOK) // an id can be one that can't be in an address
  const reading = asked.then(({room, show, onlyCertain}) => (show !== 'message' ? {} : isAboutReaction ? readReactedTo(push, room.encrypted).then(told => ({told})) : readMessage(push, {encrypted: room.encrypted, onlyCertain})))
    .catch(error => {
      console.warn('A message couldn’t be read', error)
      return {why: 'error', error: error?.name}
    })
  /** What's shown at once. */
  const first = canChangeQuietly() ? reading : reading.then(async read => {
    if (!read.isFetching) return read
    const {told, ...more} = await waitPatiently(read.soon) ?? {}
    return told ? {...read, told, ...more, soon: undefined} : read
  })
  /** Whether it's the first notification for this message, and the person wants to see texts. */
  let isNotable = false
  let wasOpen = false
  await inTurn(async () => {
    const [{told}, look] = await Promise.all([first, looked])
    const places = await self.openPlaces()
    const isOpenThere = await isPushIn(push, places ?? [])
    const tagIf = isExact => (isAboutReaction ? reactionTag(roomId, isExact && reactedTo(push)) : tagOf(roomId, isExact ? push.threadId : undefined))
    if (isOpenThere && self.onScreen.needsNoneWhileVisible) {
      wasOpen = true
      const tag = tagIf(true)
      return tag === roomId ? undefined : takeDown(tag) // it would lack this message. One for the whole room stays, because it can be about other threads.
    }
    const actions = isAboutReaction || isInvitation(push) ? [] : [REPLY]
    for (;;) {
      const before = given
      // Only now, because it may have changed meanwhile.
      const known = await knownOf(roomId, until)
      const {room, show, onlyCertain} = known
      const tag = tagIf(isOpen(show))
      const coming = new Map(onItsWay) // from before looking, or one that shows meanwhile would be in neither
      const there = await self.registration.getNotifications().catch(() => [])
      const last = coming.get(tag) ?? newestOf(lastWith(tag, there))
      if (given !== before) continue // One that came later didn't wait for this any more, and must not be replaced.
      const mayTell = !onlyCertain || (await asked).onlyCertain // or it was read by the looser choice
      const {data, isRepeated} = (isAboutReaction ? composeReaction : compose)(push, {room, told: mayTell ? told : undefined, show, onlyCertain, last})
      // Each one of the room carries it on, and it's gone once they all are: whoever dealt with them wants to hear of what's new.
      const now = Date.now()
      const lastSound = (kind, isAnywhere = false) => Math.max(0, ...[...there.map(newestOf), ...coming.values()].map(data => ((isAnywhere || data?.roomId === roomId) && data?.[kind] <= now ? data[kind] : 0)))
      // A reaction is quiet after either, but the message that comes after it isn't.
      const sounded = Math.max(lastSound('sounded'), isAboutReaction ? lastSound('buzzed') : 0)
      // All invitations together make one, and quiet nothing else.
      const invited = isInvitation(push) ? lastSound('invited', true) : 0
      const isSilent = isOpenThere || room.look?.silent === true || isRepeated || now - Math.max(sounded, invited) < QUIET_MS
      data[isAboutReaction ? 'buzzed' : 'sounded'] = isSilent ? sounded : now
      // A message in the room takes the invitation's place, and then this one still has to be known.
      if (isInvitation(push)) data.invited = isSilent ? invited : now
      else if (last?.invited) data.invited = last.invited
      data.nth = (last?.nth ?? 0) + 1 // not the time: a clock can be set back
      data.cameAt = now
      isNotable = show === 'message' && !isRepeated
      await give(tag, data, {...(isOpen(show) ? look : LOOK), ...addressFor(data, known), renotify: !isSilent, silent: isSilent, actions})
      const wanted = ({show, onlyCertain, room: {look}}) => JSON.stringify([show, onlyCertain, look])
      const after = await knownOf(roomId, until)
      // Signed out, or chose to see less, while it was being put together. If either couldn't be read, it says the least already, or what was right.
      const isOutdated = !known.isUnsure && !after.isUnsure && wanted(after) !== wanted(known)
      // Where it's open the app shows the message itself. A newer one stays. And while somebody is there, the app sets the number on its icon.
      if (after.isUnsure) lookAgain(tag, data)
      if (isOutdated || isOpenThere) await takeDown(tag, data.arrived)
      else if (!places && show && !isAboutReaction && Number.isSafeInteger(unread)) void self.navigator.setAppBadge?.(unread)?.catch(() => {}) // not waited for: the text comes after this
      if (isOutdated) continue
      if (places && !isOpenThere) await self.notes.tellPages({announced: true}) // it can have been read by now, and nothing else tells achat to look
      return
    }
  })
  const noted = noteShown(wasOpen)
  if (!isNotable) return noted
  const {soon, ...read} = await first
  delete read.isFetching
  const filled = soon?.then(async ({told, ...more}) => ({...more, ...(told && canChangeQuietly() && {isFilled: await fillIn(push, told, (await asked).onlyCertain)})}))
  if (filled) goOnWith(filled)
  await Promise.all([noted, noteText?.({...read, soon: filled})])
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

/** Nobody can see whether a file that's being delivered still moves. So long Chromium lets it go on, too, and the page takes over after that
 *  (`TURN_WITHIN_MS`, src/engine/deliveries.ts). */
const DELIVERS_MS = 5 * 60_000
self.addEventListener('message', event => {
  if (event.data === 'stay awake') event.waitUntil(Promise.allSettled(underway))
  if (event.data === 'send-push-reports') event.waitUntil(sendReports())
  if (event.data?.takeDown) {
    const [port] = event.ports
    const isAtIt = () => port.postMessage('heard') // or the page closes them itself
    isAtIt()
    event.waitUntil(takeDownAll(event.data.takeDown, isAtIt).then(() => port.postMessage('done'), error => console.warn('A notification may still be there', error)))
  }
  if (event.data?.countAgain) event.waitUntil(countAgain(event.data.countAgain).catch(error => console.warn('The number of messages in a notification may be wrong', error)))
  if (event.data === 'deliver') event.waitUntil(Promise.race([self.deliverHere(self.registration).catch(error => console.warn('A file couldn’t be delivered', error)), new Promise(resolve => setTimeout(resolve, DELIVERS_MS))]))
  if (event.data === 'how-notes-go') event.waitUntil(self.notes.sayHowNotesGo(event.ports[0], openKept(), stored(caches.open(CACHE), SINCE, 'at')))
  if (event.data === 'keep-newest') event.waitUntil(whileItComes(keepNewest().catch(() => {}))) // no connection
  if (typeof event.data?.started === 'string') event.waitUntil(whileItComes(settle(event.data.started, event.data.engine).catch(error => console.warn('This version isn’t kept', error))))
})

/** Where a tap leads: as an address, and as a message for a window that's there. */
const leadTo = ({roomId, eventId, threadId, arrived} = {}, toWrite = false) => {
  if (!roomId) return {address: '/'}
  // As `tappedHref` in src/app/route.ts makes it. The app looks whether what arrived is in a thread. Never that thread's own address, with nothing after it: to one that's open already, Safari would load achat anew.
  const inThread = threadId ? ['thread', threadId] : []
  const place = [roomId, ...(toWrite && arrived ? [...inThread, 'write', ...(threadId === undefined ? [arrived] : [])] : eventId ? ['message', eventId] : [...inThread, ...(arrived ? ['arrived', arrived] : [])])]
  return {
    address: `/#/room/${place.map(encodeURIComponent).join('/')}`,
    message: {openRoom: roomId, atMessage: eventId, inThread: threadId, arrived, ...(toWrite && {toWrite})},
  }
}

for (const ended of ['backgroundfetchsuccess', 'backgroundfetchfail', 'backgroundfetchabort']) self.addEventListener(ended, event => event.waitUntil(self.deliveredInBackground(event.registration)))
self.addEventListener('backgroundfetchclick', event => event.waitUntil(self.bringUp(leadTo(), openKept())))

self.addEventListener('notificationclick', event => {
  const {notification} = event
  if (notification.tag) self.onScreen.wasTapped(notification)
  const isDone = () => {
    if (notification.tag) goOnWith(inTurn(() => takeDown(notification.tag, notification.data?.arrived)))
    else notification.close()
  }
  // Taken down only once achat is on the screen, so that whoever sees nothing happen can tap again.
  event.waitUntil(self.bringUp(leadTo(notification.data ?? undefined, event.action === REPLY.action), openKept(), isDone))
})

// @vitest-environment node
// The parts of public/sw.js that scripts/push-test.mjs can't reach in a real browser.
import {createHash} from 'node:crypto'
import {existsSync, readFileSync} from 'node:fs'
import {describe, expect, it, vi} from 'vitest'
import {readShared} from '../src/features/shareTarget/shared.ts'

const ping = {pingId: 'p', deviceId: 'd', sentAt: 0}

/** Runs the real file. `fire` resolves when everything passed to waitUntil has settled. */
const start = ({windows = [], shown = [], reminders, status = 204, showNotification = vi.fn(async () => {})} = {}) => {
  const [listeners, stored] = [{}, new Map()]
  const pathOf = key => new URL(key.url ?? key, 'https://achat.example').pathname
  const cache = {
    keys: async () => [...stored.keys()].map(path => ({url: `https://achat.example${path}`})), match: async key => stored.get(pathOf(key))?.clone(),
    put: async (key, value) => void stored.set(pathOf(key), value), delete: async key => stored.delete(pathOf(key)),
  }
  const server = {status, fetch: vi.fn(async () => new Response(null, {status: server.status}))}
  const [openWindow, setAppBadge] = [vi.fn(), vi.fn()]
  if (reminders) stored.set('/reminders', new Response(JSON.stringify(reminders)))
  const self = {
    addEventListener: (type, listener) => (listeners[type] = listener), location: {origin: 'https://achat.example'},
    registration: {showNotification, getNotifications: async () => shown}, navigator: {setAppBadge}, clients: {matchAll: async () => windows.map(one => ({url: 'https://achat.example/', ...one})), openWindow},
  }
  const load = path => new Function('self', 'caches', 'fetch', 'importScripts', readFileSync(`public${path}`, 'utf8'))(
    self, {open: async () => cache, delete: async () => stored.clear()}, server.fetch, (...paths) => paths.forEach(load))
  load('/sw.js')
  const fire = async (type, event) => {
    const waits = []
    listeners[type]({...event, waitUntil: promise => waits.push(promise)})
    await Promise.all(waits)
  }
  return {fire, stored, server, openWindow, showNotification, setAppBadge}
}

it('keeps a report while the server is failing', async () => {
  const {fire, stored, server} = start({status: 503})
  await fire('push', {data: {json: () => ping}})
  expect(stored.size).toBe(1)
  server.status = 204
  await fire('message', {data: 'send-push-reports'})
  expect(server.fetch).toHaveBeenCalledTimes(2)
  expect(stored.size).toBe(0)
})

it('does not claim arrival when the notification could not be shown', async () => {
  const {fire, stored, server} = start({showNotification: () => Promise.reject(new Error('blocked'))})
  await expect(fire('push', {data: {json: () => ping}})).rejects.toThrow('blocked')
  expect(stored.size).toBe(0)
  expect(server.fetch).not.toHaveBeenCalled()
})

it.each([['text/javascript', 1, []], ['text/html; charset=utf-8', 0, ['part-missing']]])('keeps a file of the app, and says so when it gets the page instead of a missing one: %s', async (type, kept, told) => {
  const postMessage = vi.fn()
  const {fire, stored, server} = start({windows: [{postMessage}]})
  server.fetch.mockResolvedValue(new Response('x', {headers: {'content-type': type}}))
  let answer
  const request = {method: 'GET', url: 'https://achat.example/assets/a-1.js'}
  await fire('fetch', {request, respondWith: promise => (answer = promise)})
  expect(await (await answer).text()).toBe('x')
  expect(stored.size).toBe(kept)
  expect(postMessage.mock.calls.flat()).toEqual(told)
})

describe('opening without a connection', () => {
  const html = {'content-type': 'text/html'}
  /** A version of the app as Vite builds it: a page that names a script, which names a worker, which names the engine. */
  const version = n => ({
    '/': [`<script src="/assets/index-${n}.js"></script><link href="/assets/style-1.css">`, html],
    [`/assets/index-${n}.js`]: [`new Worker(new URL("/assets/worker-${n}.js",""));import("./emoji-${n}.js")`, {'content-type': 'text/javascript'}],
    // The second is only a name inside the engine's code.
    [`/assets/worker-${n}.js`]: ['fetch("/assets/engine-1.wasm");({"./engine_bg.js":{}})', {'content-type': 'text/javascript'}],
    '/assets/style-1.css': ['', {'content-type': 'text/css'}],
    '/assets/engine-1.wasm': ['', {'content-type': 'application/wasm'}],
    [`/assets/emoji-${n}.js`]: ['', {'content-type': 'text/javascript'}],
  })
  const FIRST = Object.keys(version(1)).sort()
  /** `online` is what the server has. Without it there's no connection. */
  const setUp = () => {
    const world = start()
    world.online = version(1)
    world.server.fetch.mockImplementation(async request => {
      if (!world.online) throw new TypeError('offline')
      const {pathname} = new URL(request.url ?? request, 'https://achat.example')
      // As Cloudflare does with an address it has nothing for.
      const [text, headers] = world.online[pathname] ?? world.online['/']
      return new Response(text, {headers})
    })
    const ask = async (path, mode = 'no-cors') => {
      let answer
      await world.fire('fetch', {request: {method: 'GET', url: `https://achat.example${path}`, mode}, respondWith: promise => (answer = promise)})
      return (await answer).text()
    }
    return {...world, open: () => ask('/', 'navigate'), ask, started: n => world.fire('message', {data: {started: `/assets/index-${n}.js`}}), set: online => { world.online = online },
      kept: () => [...world.stored.keys()].filter(path => path !== '/next').sort()}
  }

  it('works once the app has started, although nothing had been asked for through here', async () => {
    const {started, set, open, ask, kept} = setUp()
    await started(1)
    expect(kept()).toEqual(FIRST)
    set(null)
    expect(await open()).toContain('index-1')
    expect(await ask('/assets/worker-1.js')).toContain('engine')
  })

  it('opens the last version that started when the connection goes during the first look at a new one', async () => {
    const {started, set, open, ask} = setUp()
    await started(1)
    set(version(2))
    expect(await open()).toContain('index-2')
    await ask('/assets/index-2.js')
    set(null)
    expect(await open()).toContain('index-1')
    expect(await ask('/assets/index-1.js')).toContain('worker-1')
  })

  it('opens the new one as soon as that has started, without another request', async () => {
    const {started, set, open, ask, server} = setUp()
    await started(1)
    set(version(2))
    await open()
    for (const path of ['/assets/index-2.js', '/assets/worker-2.js']) await ask(path)
    set(null)
    server.fetch.mockClear()
    await started(2)
    expect(server.fetch.mock.calls.map(([request]) => request.url ?? request)).toEqual(['/assets/engine_bg.js']) // for the rest
    expect(await open()).toContain('index-2')
  })

  it('throws away what only older versions need, once it has all of the new one', async () => {
    const {started, set, open, kept, stored} = setUp()
    await started(1)
    stored.set('/push/test/received/p', new Response('{}'))
    set(version(2))
    await open()
    await started(2)
    expect(kept()).toEqual([...Object.keys(version(2)), '/push/test/received/p'].sort())
  })

  it('throws nothing away as long as it doesn’t have all of the new one', async () => {
    const {started, set, open, ask, kept} = setUp()
    await started(1)
    set(version(2))
    await open()
    for (const path of ['/assets/index-2.js', '/assets/worker-2.js']) await ask(path)
    set(null)
    await started(2)
    expect(kept()).toEqual(expect.arrayContaining(FIRST))
  })

  // The newer engine may have changed what's stored by then.
  it('opens nothing rather than an older version than the one that has started', async () => {
    const {started, set, open} = setUp()
    await started(1)
    const broken = version(2)
    delete broken['/assets/worker-2.js']
    set(broken)
    await open()
    await started(2)
    set(null)
    await expect(open()).rejects.toThrow('offline')
  })

  it('goes by the version that says it has started, not by the newest page', async () => {
    const {started, set, open, kept} = setUp()
    await started(1)
    set(version(2))
    await open() // and it came too late, so the first is still running
    await started(1)
    expect(kept()).toEqual(FIRST)
    set(null)
    expect(await open()).toContain('index-1')
  })

  it.each(['before', 'after'])('isn’t confused by other pages of ours, such as a licence, opened %s the app has started', async when => {
    const {started, set, open, ask} = setUp()
    await started(1)
    set({...version(2), '/licenses/x.txt': ['MIT License', {'content-type': 'text/plain'}]})
    await open()
    for (const path of ['/assets/index-2.js', '/assets/worker-2.js']) await ask(path)
    if (when === 'after') await started(2)
    expect(await ask('/licenses/x.txt', 'navigate')).toContain('MIT')
    set(null)
    await started(2)
    expect(await open()).toContain('index-2')
    expect(await ask('/assets/index-2.js')).toContain('worker-2')
  })

  it('keeps one version after the other, so that none takes parts from the next', async () => {
    const {started, set, open, kept, server} = setUp()
    const answer = server.fetch.getMockImplementation()
    const slow = new Promise(resolve => setTimeout(resolve, 50))
    server.fetch.mockImplementation(async request => {
      if (String(request.url ?? request).includes('emoji-1')) await slow
      return answer(request)
    })
    const first = started(1)
    await new Promise(resolve => setTimeout(resolve, 10))
    set({...version(1), ...version(2)})
    await open()
    await Promise.all([first, started(2)])
    expect(kept()).toEqual(Object.keys(version(2)).sort())
  })
})

it('takes the page for merging for no open conversation: a message there still notifies, and a tap opens the app', async () => {
  const merging = {url: 'https://achat.example/merge/7', visibilityState: 'visible', postMessage: vi.fn(), focus: vi.fn()}
  const {fire, showNotification, openWindow} = start({windows: [merging]})
  await fire('push', {data: {json: () => ({type: 'message', roomId: '!a:x', eventId: '$e'})}})
  expect(showNotification).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({silent: false}))
  await fire('notificationclick', {notification: {close: vi.fn(), data: {roomId: '!a:x'}}})
  expect(openWindow).toHaveBeenCalledWith('/#/room/!a%3Ax')
  expect([merging.postMessage, merging.focus].flatMap(({mock}) => mock.calls)).toEqual([])
})

// An extension can put anything into the cache, and the browser goes by the headers that come from there. A
// page without this one could ask for the owner's passkey, and look like the page for merging.
it.each([['none', {}], ['others', {'permissions-policy': 'publickey-credentials-get=(self)'}], ['one that can’t be read', {'permissions-policy': '(('}],
  ['those of the page for merging', {'cross-origin-opener-policy': 'same-origin', 'cross-origin-embedder-policy': 'require-corp', 'set-cookie': 'a=b'}]])('shows the kept page with none of the headers that could give it more, whatever it was kept with: %s', async (_, headers) => {
  const {fire, stored, server} = start()
  const [, permissions] = /^ {2}Permissions-Policy: (.*)$/m.exec(readFileSync('public/_headers', 'utf8'))
  stored.set('/', new Response('kept', {headers: {'content-type': 'text/html', 'content-security-policy': 'the usual', ...headers}}))
  server.fetch.mockRejectedValue(new TypeError('offline'))
  let answer
  await fire('fetch', {request: {method: 'GET', url: 'https://achat.example/', mode: 'navigate'}, respondWith: promise => (answer = promise)})
  const response = await answer
  expect([await response.text(), Object.fromEntries(response.headers)]).toEqual(['kept', {
    'content-type': 'text/html; charset=utf-8', 'content-security-policy': 'the usual', 'permissions-policy': permissions, 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer',
  }])
})

// The owner merges with a passkey there, so nothing kept on the device may stand in for it.
it('leaves the page for merging to the server', async () => {
  const {fire, stored, server} = start()
  stored.set('/', new Response('the app'))
  for (const [path, mode] of [['/merge/7', 'navigate'], ['/merge/page.js', 'no-cors'], ['/merge/', 'navigate']]) {
    const respondWith = vi.fn()
    await fire('fetch', {request: {method: 'GET', url: `https://achat.example${path}`, mode}, respondWith})
    expect(respondWith).not.toHaveBeenCalled()
  }
  expect(server.fetch).not.toHaveBeenCalled()
  expect(stored.size).toBe(1)
})

describe('an extension', () => {
  const [code, hash] = ['export default 1', createHash('sha256').update('export default 1').digest('hex')]
  const ask = async (kept, path, mode = 'cors') => {
    const {fire, stored, server} = start()
    if (kept) stored.set(path, new Response(kept))
    let answer
    await fire('fetch', {request: {method: 'GET', url: `https://achat.example${path}`, mode}, respondWith: promise => (answer = promise)})
    const response = await answer
    expect(server.fetch, 'the network must never be asked').not.toHaveBeenCalled()
    return {status: response.status, type: response.headers.get('content-type'), text: await response.text()}
  }
  it('is answered from what was approved', async () => {
    expect(await ask(code, `/extension/any/${hash}.js`)).toEqual({status: 200, type: 'text/javascript', text: code})
  })
  it.each([
    ['other code than the address says', `${code} + 1`, `/extension/any/${hash}.js`], ['nothing', null, `/extension/any/${hash}.js`], ['no hash', code, '/extension/any'],
  ])('isn’t there with %s', async (_, kept, path) => {
    expect(await ask(kept, path)).toMatchObject({status: 404, text: ''})
    expect(await ask(kept, path, 'navigate')).toMatchObject({status: 404, text: ''})
  })
})

it('sets the number on the app’s icon with achat closed', async () => {
  const {fire, setAppBadge} = start()
  await fire('push', message)
  expect(setAppBadge).toHaveBeenCalledWith(3)
})

it('shows a notification for a push with no content', async () => {
  const {fire, showNotification} = start()
  await fire('push', {data: null})
  expect(showNotification).toHaveBeenCalledOnce()
})

it('goes to the open app when a notification is tapped, or opens it', async () => {
  const notification = {close: vi.fn()}
  const open = {focus: vi.fn()}
  const running = start({windows: [open]})
  await running.fire('notificationclick', {notification})
  expect(notification.close).toHaveBeenCalledOnce()
  expect(open.focus).toHaveBeenCalledOnce()
  expect(running.openWindow).not.toHaveBeenCalled()

  const closed = start()
  await closed.fire('notificationclick', {notification})
  expect(closed.openWindow).toHaveBeenCalledWith('/')
})

const message = {data: {json: () => ({type: 'message', roomId: '!a:x', unread: 3})}}

it('still shows one while the app is on screen, as iPhones require, but takes it down again', async () => {
  const shown = [{close: vi.fn()}]
  const {fire, showNotification} = start({windows: [{visibilityState: 'visible'}], shown})
  await fire('push', message)
  expect(showNotification).toHaveBeenCalledWith('achat', expect.objectContaining({silent: true}))
  expect(shown[0].close).toHaveBeenCalledOnce()
})

it('leads to the message that was announced, because it can be in a thread', async () => {
  const {fire, showNotification, openWindow} = start()
  await fire('push', {data: {json: () => ({type: 'message', roomId: '!a:x', eventId: '$e/1', unread: 3})}})
  const [, {data}] = showNotification.mock.calls[0]
  await fire('notificationclick', {notification: {close: vi.fn(), data}})
  expect(openWindow).toHaveBeenCalledWith('/#/room/!a%3Ax/arrived/%24e%2F1')
  const open = {focus: vi.fn(), postMessage: vi.fn()}
  await start({windows: [open]}).fire('notificationclick', {notification: {close: vi.fn(), data}})
  expect(open.postMessage).toHaveBeenCalledWith({openRoom: '!a:x', arrived: '$e/1'})
})

it('opens the thread whose notification was tapped, without having to look for it', async () => {
  const notification = {close: vi.fn(), data: {roomId: '!a:x', threadId: '$t/1', arrived: '$e'}}
  const closed = start()
  await closed.fire('notificationclick', {notification})
  expect(closed.openWindow).toHaveBeenCalledWith('/#/room/!a%3Ax/thread/%24t%2F1')
  const open = {focus: vi.fn(), postMessage: vi.fn()}
  await start({windows: [open]}).fire('notificationclick', {notification})
  expect(open.postMessage).toHaveBeenCalledWith({openRoom: '!a:x', inThread: '$t/1', arrived: '$e'})
})

it('opens the room whose notification was tapped', async () => {
  const notification = {close: vi.fn(), data: {roomId: '!a:x'}}
  const closed = start()
  await closed.fire('notificationclick', {notification})
  expect(closed.openWindow).toHaveBeenCalledWith('/#/room/!a%3Ax')
  const open = {focus: vi.fn(), postMessage: vi.fn()}
  await start({windows: [open]}).fire('notificationclick', {notification})
  expect(open.postMessage).toHaveBeenCalledWith({openRoom: '!a:x'})
})

const reminder = {data: {json: () => ({type: 'reminder', id: 'one'})}}

it('says which room a reminder is about, from what this device knows, and keeps it up while the app is open', async () => {
  const shown = [{close: vi.fn()}]
  const known = start({reminders: {one: {roomId: '!a:x', eventId: '$e', roomName: 'Dinner'}}, windows: [{visibilityState: 'visible'}], shown})
  await known.fire('push', reminder)
  expect(known.showNotification).toHaveBeenCalledWith('Dinner', expect.objectContaining({body: 'Reminder about a message', tag: 'reminder:one', data: {roomId: '!a:x', eventId: '$e'}}))
  expect(shown[0].close).not.toHaveBeenCalled()
  const unknown = start()
  await unknown.fire('push', reminder)
  expect(unknown.showNotification).toHaveBeenCalledWith('achat', expect.objectContaining({body: 'Reminder about a message'}))
  await unknown.fire('notificationclick', {notification: {close: vi.fn(), data: unknown.showNotification.mock.calls[0][1].data}})
  expect(unknown.openWindow).toHaveBeenCalledWith('/')
})

it('goes to the message when a reminder is tapped', async () => {
  const notification = {close: vi.fn(), data: {roomId: '!a:x', eventId: '$e/1'}}
  const closed = start()
  await closed.fire('notificationclick', {notification})
  expect(closed.openWindow).toHaveBeenCalledWith('/#/room/!a%3Ax/message/%24e%2F1')
  const open = {focus: vi.fn(), postMessage: vi.fn()}
  await start({windows: [open]}).fire('notificationclick', {notification})
  expect(open.postMessage).toHaveBeenCalledWith({openRoom: '!a:x', atMessage: '$e/1'})
})

const {share_target: target} = JSON.parse(readFileSync('public/manifest.webmanifest', 'utf8'))
/** As the browser does it, by what the manifest says. */
const share = async ({fire}, {files = [], ...texts}, read = async form => form) => {
  const form = new FormData()
  Object.entries(texts).forEach(([name, text]) => form.set(target.params[name], text))
  files.forEach(file => form.append(target.params.files[0].name, file))
  let answer
  const request = {method: target.method, url: `https://achat.example${target.action}`, formData: () => read(form)}
  await fire('fetch', {request, respondWith: promise => (answer = promise)})
  return answer
}

it('keeps what another app shares on the device, and opens the screen that asks where it goes', async () => {
  const app = start()
  await share(app, {text: 'an earlier one'})
  const answer = await share(app, {title: 'Lake house', text: 'By the water\nhttps://maps.example/x', files: [new File(['jpeg'], 'lake.jpg', {type: 'image/jpeg'})]})
  expect([answer.status, answer.headers.get('location')]).toEqual([303, 'https://achat.example/#/screen/share'])
  expect(app.server.fetch).not.toHaveBeenCalled()
  expect(app.stored.size).toBe(1)
  const {text, files} = readShared(await app.stored.get('/share').formData())
  expect(text).toBe('Lake house\nBy the water\nhttps://maps.example/x')
  expect([files[0].name, files[0].type, await files[0].text()]).toEqual(['lake.jpg', 'image/jpeg', 'jpeg'])
})

it('doesn’t offer an earlier share as if it were one that couldn’t be kept', async () => {
  const app = start()
  await share(app, {text: 'an earlier one'})
  const answer = await share(app, {text: 'too large'}, () => Promise.reject(new Error('no space')))
  expect(answer.status).toBe(303)
  expect(app.stored.size).toBe(0)
})

it.each([
  ['a message', message], ['a reminder', reminder], ['a test', {data: {json: () => ping}}], ['anything else', {data: null}],
])('shows achat’s own icons on a notification for %s, not Android’s bell', async (_, push) => {
  const {fire, showNotification} = start()
  await fire('push', push)
  const [, {icon, badge}] = showNotification.mock.calls[0]
  expect([icon, badge]).toEqual(['/icon-192.png', '/badge-96.png'])
  expect([icon, badge].filter(path => !existsSync(`public${path}`))).toEqual([])
})

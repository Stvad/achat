// @vitest-environment node
// The parts of public/sw.js that scripts/push-test.mjs can't reach in a real browser.
import {createHash} from 'node:crypto'
import {existsSync, readFileSync} from 'node:fs'
import {describe, expect, it, vi} from 'vitest'
import {readShared} from '../src/features/shareTarget/shared.ts'

const ping = {pingId: 'p', deviceId: 'd', sentAt: 0}

/** Runs the real file. `fire` resolves when everything passed to waitUntil has settled, also what comes with the answer. */
const start = ({windows = [], shown = [], reminders, status = 204, showNotification = vi.fn(async () => {})} = {}) => {
  const [listeners, stored] = [{}, new Map()]
  const cache = {
    keys: async () => [...stored.keys()], match: async key => stored.get(key)?.clone(),
    put: async (key, value) => void stored.set(key, value), delete: async key => stored.delete(key),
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
    listeners[type]({
      ...event, waitUntil: promise => waits.push(promise),
      respondWith: answer => {
        waits.push(answer)
        event.respondWith(answer)
      },
    })
    for (const each of waits) await each // more can be added meanwhile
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

it.each([['text/javascript', 200, 1, []], ['text/plain', 404, 0, ['part-missing']], ['text/html; charset=utf-8', 200, 0, ['part-missing']]])('keeps a file of the app, and says so when it’s missing: %s, %i', async (type, status, kept, told) => {
  const postMessage = vi.fn()
  const {fire, stored, server} = start({windows: [{postMessage}]})
  server.fetch.mockResolvedValue(new Response('x', {status, headers: {'content-type': type}}))
  let answer
  const request = {method: 'GET', url: 'https://achat.example/assets/a-1.js'}
  await fire('fetch', {request, respondWith: promise => (answer = promise)})
  expect(await (await answer).text()).toBe('x')
  expect(stored.size).toBe(kept)
  expect(postMessage.mock.calls.flat()).toEqual(told)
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
    expect(response.headers.get('permissions-policy')).toContain('publickey-credentials-get=()')
    expect(response.headers.get('content-security-policy')).toMatch(/default-src 'none'.*sandbox/)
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
  const {fire, stored, setAppBadge} = start()
  stored.set('/show', Response.json({show: 'name'})) // as the app leaves it once notifications are on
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
  const answer = await share(app, {title: 'Lake house', text: 'By the water\nhttps://maps.example/x', files: [new File(['jpeg'], 'lake.jpg', {type: 'image/jpeg'})]})
  expect([answer.status, answer.headers.get('location')]).toEqual([303, 'https://achat.example/#/screen/share'])
  expect(app.server.fetch).not.toHaveBeenCalled()
  expect(app.stored.size).toBe(1)
  const {text, files} = readShared(await [...app.stored.values()][0].formData())
  expect(text).toBe('Lake house\nBy the water\nhttps://maps.example/x')
  expect([files[0].name, files[0].type, await files[0].text()]).toEqual(['lake.jpg', 'image/jpeg', 'jpeg'])
})

it('keeps what was shared before, and says so when something can’t be kept', async () => {
  vi.useFakeTimers()
  const app = start()
  await share(app, {text: 'an earlier one'})
  vi.advanceTimersByTime(1)
  await share(app, {text: 'another'})
  const answer = await share(app, {text: 'too large'}, () => Promise.reject(new Error('no space')))
  expect([answer.status, answer.headers.get('location')]).toEqual([303, 'https://achat.example/#/screen/share/not-kept'])
  const kept = await Promise.all([...app.stored.values()].map(async one => readShared(await one.formData()).text))
  expect(kept).toEqual(['an earlier one', 'another'])
  vi.useRealTimers()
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

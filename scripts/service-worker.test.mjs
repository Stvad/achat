// @vitest-environment node
// The parts of public/sw.js that scripts/push-test.mjs can't reach in a real browser.
import {createHash} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {describe, expect, it, vi} from 'vitest'
import {noDatabase} from './noDatabase.mjs'
import {readShared} from '../src/features/shareTarget/shared.ts'

const ping = {pingId: 'p', deviceId: 'd', sentAt: 0}

/** Runs the real file. `fire` resolves when everything passed to waitUntil has settled, also what comes with the answer. */
const start = ({windows = [], shown = [], reminders, reminded, remindersBefore, rooms, show, onlyCertain, opensAddress, status = 204, showNotification = vi.fn(async () => {}), openCache = async cache => cache, claim = async () => {}} = {}) => {
  const [listeners, stored] = [{}, new Map()]
  const cache = {
    keys: async () => [...stored.keys()], match: async key => stored.get(key)?.clone(),
    put: async (key, value) => void stored.set(key, value), delete: async key => stored.delete(key),
  }
  const server = {status, fetch: vi.fn(async () => new Response(null, {status: server.status}))}
  const there = windows.map(one => ({url: 'https://achat.example/', postMessage: () => {}, ...one}))
  there.filter(({focus}) => focus).forEach((one, at) => { one.focus = async () => { windows[at].focus(); one.visibilityState = 'visible' } })
  const openWindow = vi.fn(async () => void there.push({url: 'https://achat.example/', visibilityState: 'visible', postMessage: () => {}}))
  const setAppBadge = vi.fn()
  if (show) stored.set('/show', new Response(JSON.stringify({show, onlyCertain, opensAddress})))
  if (rooms) stored.set('/rooms', new Response(JSON.stringify(rooms)))
  if (reminders) stored.set('/reminders', new Response(JSON.stringify(reminders)))
  if (reminded) stored.set('/reminded', new Response(JSON.stringify(reminded)))
  const self = {
    addEventListener: (type, listener) => (listeners[type] = listener), location: {origin: 'https://achat.example'},
    registration: {showNotification, getNotifications: async () => shown}, navigator: {setAppBadge, userAgent: 'Browser/1'}, clients: {matchAll: async () => there, openWindow, claim},
  }
  const load = path => new Function('self', 'indexedDB', 'caches', 'fetch', 'importScripts', readFileSync(`public${path}`, 'utf8'))(
    self, noDatabase, {has: async () => true, open: async name => (name === 'achat-reminders-v1' ? {match: async () => remindersBefore && Response.json(remindersBefore)} : openCache(cache)), delete: async () => stored.clear()}, server.fetch, (...paths) => paths.forEach(load))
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
  return {self, fire, stored, server, openWindow, showNotification, setAppBadge}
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

// An extension can put anything into the cache, and the browser goes by the headers that come from there. A
// page without this one could ask for the owner's fingerprint, and achat allows no passkeys.
it.each([['none', {}], ['others', {'permissions-policy': 'publickey-credentials-get=(self)'}], ['one that can’t be read', {'permissions-policy': '(('}],
  ['those that a page for passkeys has', {'cross-origin-opener-policy': 'same-origin', 'cross-origin-embedder-policy': 'require-corp', 'set-cookie': 'a=b'}]])('shows the kept page with none of the headers that could give it more, whatever it was kept with: %s', async (_, headers) => {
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

it('still shows one for the open chat, as iPhones require, but takes it down again', async () => {
  const shown = [{close: vi.fn()}]
  const {fire, showNotification} = start({windows: [{visibilityState: 'visible', postMessage: (_, [port]) => port.postMessage({open: [{roomId: '!a:x', threadId: null}]})}], shown})
  await fire('push', {data: {json: () => ({...message.data.json(), threadId: null})}})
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
  expect(open.postMessage).toHaveBeenCalledWith({openRoom: '!a:x', arrived: '$e/1', at: expect.any(Number), address: expect.any(String)})
})

it('opens the thread whose notification was tapped, without having to look for it', async () => {
  const notification = {close: vi.fn(), data: {roomId: '!a:x', threadId: '$t/1', arrived: '$e'}}
  const closed = start()
  await closed.fire('notificationclick', {notification})
  expect(closed.openWindow).toHaveBeenCalledWith('/#/room/!a%3Ax/thread/%24t%2F1/arrived/%24e')
  const open = {focus: vi.fn(), postMessage: vi.fn()}
  await start({windows: [open]}).fire('notificationclick', {notification})
  expect(open.postMessage).toHaveBeenCalledWith({openRoom: '!a:x', inThread: '$t/1', arrived: '$e', at: expect.any(Number), address: expect.any(String)})
})

it('leads to the text box with “Reply”, in the thread if it knows that', async () => {
  for (const [data, address] of [
    [{roomId: '!a:x', arrived: '$e/1'}, '/#/room/!a%3Ax/write/%24e%2F1'],
    [{roomId: '!a:x', threadId: null, arrived: '$e/1'}, '/#/room/!a%3Ax/answer/%24e%2F1'],
    [{roomId: '!a:x', threadId: '$t/1', arrived: '$e/1'}, '/#/room/!a%3Ax/thread/%24t%2F1/write/%24e%2F1'],
  ]) {
    const click = {action: 'reply', notification: {close: vi.fn(), data}}
    const closed = start()
    await closed.fire('notificationclick', click)
    expect(closed.openWindow).toHaveBeenCalledWith(address)
    expect(click.notification.close).toHaveBeenCalledOnce()
    const open = {focus: vi.fn(), postMessage: vi.fn()}
    await start({windows: [open]}).fire('notificationclick', click)
    const [[told], [asked]] = open.postMessage.mock.calls
    expect(told).toEqual({openRoom: '!a:x', inThread: data.threadId, arrived: '$e/1', toWrite: true, at: expect.any(Number), address: expect.any(String)})
    expect(asked, 'by the time of the tap, the page knows that it’s the same one').toMatchObject({isSeen: true, mayGo: true, to: told})
    expect(open.focus).toHaveBeenCalledOnce()
  }
})

it('opens the room whose notification was tapped', async () => {
  const notification = {close: vi.fn(), data: {roomId: '!a:x'}}
  for (const action of ['', 'reply']) { // without a message there's nothing to look for
    const closed = start()
    await closed.fire('notificationclick', {notification, action})
    expect(closed.openWindow).toHaveBeenCalledWith('/#/room/!a%3Ax')
  }
  const open = {focus: vi.fn(), postMessage: vi.fn()}
  await start({windows: [open]}).fire('notificationclick', {notification})
  expect(open.postMessage).toHaveBeenCalledWith({openRoom: '!a:x', at: expect.any(Number), address: expect.any(String)})
})

const reminder = {data: {json: () => ({type: 'reminder', id: 'one'})}}

it('says which room a reminder is about, from what this device knows, and keeps it up while the app is open', async () => {
  const shown = [{close: vi.fn()}]
  const known = start({show: 'nothing', reminders: {one: {roomId: '!a:x', eventId: '$e', roomName: 'Dinner'}}, windows: [{visibilityState: 'visible'}], shown})
  await known.fire('push', reminder)
  expect(known.showNotification).toHaveBeenCalledWith('Dinner', expect.objectContaining({body: 'Reminder about a message', tag: 'reminder:one', data: {roomId: '!a:x', eventId: '$e'}}))
  expect(shown[0].close).not.toHaveBeenCalled()
  const unknown = start()
  await unknown.fire('push', reminder)
  expect(unknown.showNotification).toHaveBeenCalledWith('achat', expect.objectContaining({body: 'Reminder about a message'}))
  await unknown.fire('notificationclick', {notification: {close: vi.fn(), data: unknown.showNotification.mock.calls[0][1].data}})
  expect(unknown.openWindow).toHaveBeenCalledWith('/')
})

it('says of a reminder no more than an extension wants for that room, and calls it what that calls it', async () => {
  const titled = async (look, show = 'message') => {
    const {fire, showNotification} = start({show, reminders: {one: {roomId: '!a:x', eventId: '$e', roomName: 'Dinner'}}, rooms: {'!a:x': {name: 'Dinner', look}}})
    await fire('push', reminder)
    return showNotification.mock.calls[0][0]
  }
  expect(await Promise.all([undefined, {show: 'nothing'}, {show: 'odd'}, {show: 'name'}, {title: 'Lake'}, {title: 'Lake', show: 'nothing'}].map(look => titled(look)))).toEqual(['Dinner', 'achat', 'achat', 'Dinner', 'Lake', 'achat'])
  expect(await titled(undefined, null), 'with notifications off, where nobody knows what it wants').toBe('achat')
})

describe('what a reminder is about', () => {
  const [PLACE, WORDS] = [{roomId: '!a:x', eventId: '$e', roomName: 'Dinner'}, {who: 'Bea', text: 'can you bring the tickets?'}]
  const said = async ({roomName = 'Dinner', words = {}, look, person, show = 'message', isDeleted, ...given} = {}) => {
    const {self, fire, showNotification} = start({show, reminders: {one: {...PLACE, roomName}}, reminded: words && {one: {...WORDS, ...words}}, rooms: {'!a:x': {name: 'Dinner', person, look}}, ...given})
    if (isDeleted) self.wasDeleted = isDeleted
    await fire('push', reminder)
    const [title, {body}] = showNotification.mock.lastCall
    return [title, body]
  }

  it('is told as for a message: who wrote it, and what', async () => {
    expect(await said()).toEqual(['Reminder: Dinner', 'Bea: can you bring the tickets?'])
    expect(await said({roomName: 'Bea', person: '@bea:x'}), 'the title says who').toEqual(['Reminder: Bea', 'can you bring the tickets?'])
    expect(await said({roomName: 'Bea'}), 'anybody can take a group’s name').toEqual(['Reminder: Bea', 'Bea: can you bring the tickets?'])
    expect(await said({roomName: null})).toEqual(['Reminder', 'Bea: can you bring the tickets?'])
    expect(await said({words: {text: 'yes\nAda: no', who: 'Bea\nB'}})).toEqual(['Reminder: Dinner', 'Bea B: yes Ada: no'])
  })

  const [TOLD, UNTOLD] = [['Reminder: Dinner', 'Bea: can you bring the tickets?'], ['Dinner', 'Reminder about a message']]
  it('is told no further than the person chose, and an extension wants', async () => {
    for (const show of ['name', 'nothing']) expect(await said({show})).toEqual(UNTOLD)
    expect(await said({look: {show: 'name'}})).toEqual(UNTOLD)
    expect(await said({look: {show: 'nothing'}})).toEqual(['achat', UNTOLD[1]])
    expect(await said({show: null}), 'after signing out').toEqual(['achat', UNTOLD[1]])
    expect(await said({words: {isUnsure: true}})).toEqual(TOLD)
    expect(await said({words: {isUnsure: true}, onlyCertain: true})).toEqual(UNTOLD)
    expect(await said({onlyCertain: true})).toEqual(TOLD)
  })

  it('is told as before where it isn’t known', async () => {
    expect(await said({words: null})).toEqual(UNTOLD)
    for (const odd of [undefined, 7, null, {}, '\n']) for (const words of [{who: odd}, {text: odd}]) expect(await said({words})).toEqual(UNTOLD)
  })

  it('is told only of a message that this device knows', async () => {
    const place = {roomId: '!a:x', eventId: '$e', roomName: 'Dinner'}
    const untold = async given => {
      const {fire, showNotification} = start({show: 'message', reminded: {one: WORDS}, rooms: {'!a:x': {name: 'Dinner'}}, ...given})
      await fire('push', reminder)
      const [title, {body, data}] = showNotification.mock.lastCall
      return [title, body, data.eventId]
    }
    expect(await untold({})).toEqual(['achat', UNTOLD[1], undefined])
    expect(await untold({reminders: {one: {...place, eventId: undefined}}})).toEqual([...UNTOLD, undefined])
    expect(await untold({remindersBefore: {one: place}}), 'left by a version before').toEqual([...TOLD, '$e'])
  })

  it('waits for storage that’s only just waking up', async () => {
    vi.useFakeTimers()
    try {
      const wakes = new Promise(resolve => { setTimeout(resolve, 700) }) // longer than one look, public/sw/kept.js
      const {fire, showNotification} = start({show: 'message', reminders: {one: PLACE}, reminded: {one: WORDS}, rooms: {'!a:x': {name: 'Dinner'}}, openCache: async cache => ({...cache, match: async path => { await wakes; return cache.match(path) }})})
      const shown = fire('push', reminder)
      await vi.advanceTimersByTimeAsync(5000)
      await shown
      expect([showNotification.mock.lastCall[0], showNotification.mock.lastCall[1].body]).toEqual(TOLD)
    } finally {
      vi.useRealTimers()
    }
  })

  it('stays on the screen if only what’s certain may be told, and it is', async () => {
    const shown = []
    const phone = start({show: 'message', onlyCertain: true, shown, reminders: {one: PLACE}, reminded: {one: WORDS}, rooms: {'!a:x': {name: 'Dinner'}}, showNotification: vi.fn(async (_, options) => { shown.push({...options, close: vi.fn()}) })})
    await phone.fire('push', reminder)
    expect([shown.length, shown[0].close.mock.calls.length]).toEqual([1, 0])
  })

  it('has a chat’s name on one line', async () => {
    expect((await said({roomName: 'Dinner\n\u202Eevil'}))[0]).toBe('Reminder: Dinner evil')
  })

  it('isn’t told if the engine has heard that the message was deleted', async () => {
    const isDeleted = vi.fn(async () => true)
    expect(await said({isDeleted})).toEqual(UNTOLD)
    expect(isDeleted).toHaveBeenCalledWith({roomId: '!a:x', eventId: '$e'})
    expect(await said({isDeleted: async () => { throw new Error('no') }})).toEqual(TOLD)
    expect(await said({isDeleted: () => new Promise(() => {})}), 'if that takes too long').toEqual(TOLD)
  })

  it('goes again if somebody chose to see less, or signed out, while it was being shown', async () => {
    for (const next of [{show: 'name'}, {show: 'nothing'}, {show: 'message', onlyCertain: true}, null]) {
      const shown = []
      const phone = start({show: 'message', shown, reminders: {one: PLACE}, reminded: {one: WORDS}, rooms: {'!a:x': {name: 'Dinner'}}, showNotification: vi.fn(async (_, options) => {
        shown.push({...options, close: vi.fn()})
        if (next) phone.stored.set('/show', Response.json(next))
        else phone.stored.clear()
      })})
      await phone.fire('push', reminder)
      expect(shown[0].close, JSON.stringify(next)).toHaveBeenCalled()
    }
  })
})

it('goes to the message when a reminder is tapped', async () => {
  const notification = {close: vi.fn(), data: {roomId: '!a:x', eventId: '$e/1'}}
  const closed = start()
  await closed.fire('notificationclick', {notification})
  expect(closed.openWindow).toHaveBeenCalledWith('/#/room/!a%3Ax/message/%24e%2F1')
  const open = {focus: vi.fn(), postMessage: vi.fn()}
  await start({windows: [open]}).fire('notificationclick', {notification})
  expect(open.postMessage).toHaveBeenCalledWith({openRoom: '!a:x', atMessage: '$e/1', at: expect.any(Number), address: expect.any(String)})
})

it('gives a reminder the address of its message where the system opens that itself', async () => {
  const optionsOf = async given => {
    const {fire, showNotification} = start({show: 'message', reminders: {one: {roomId: '!a:x', eventId: '$e/1', roomName: 'Dinner'}}, ...given})
    await fire('push', reminder)
    return showNotification.mock.calls[0][1]
  }
  expect((await optionsOf({opensAddress: true})).navigate).toBe('https://achat.example/#/room/!a%3Ax/message/%24e%2F1')
  expect(await optionsOf({opensAddress: false})).not.toHaveProperty('navigate')
  // The room list instead of what's open would be worse than only bringing achat up.
  expect(await optionsOf({opensAddress: true, reminders: {}}), 'about nobody knows what').not.toHaveProperty('navigate')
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
  app.stored.set = () => { throw new Error('the device is full') }
  expect((await share(app, {text: 'one too many'})).headers.get('location'), 'read, but not written').toBe('https://achat.example/#/screen/share/not-kept')
  const kept = await Promise.all([...app.stored.values()].map(async one => readShared(await one.formData()).text))
  expect(kept).toEqual(['an earlier one', 'another'])
  vi.useRealTimers()
})

it.each([
  ['a message', message], ['a reminder', reminder], ['a test', {data: {json: () => ping}}], ['anything else', {data: null}],
])('brings achat’s own icons along with a notification for %s: Android would show its bell without, and Chrome wait for the network with an address', async (_, push) => {
  const {fire, showNotification} = start()
  await fire('push', push)
  const [, {icon, badge}] = showNotification.mock.calls[0]
  expect([icon, badge], 'node scripts/icons.mjs').toEqual(['icon-192', 'badge-96'].map(name => `data:image/png;base64,${readFileSync(`public/${name}.png`, 'base64')}`))
})

describe('what Settings hears about the notes', () => {
  const asked = async phone => {
    const answers = []
    await phone.fire('message', {data: 'how-notes-go', ports: [{postMessage: answer => answers.push(answer)}]})
    expect(answers).toHaveLength(1)
    return answers[0]
  }

  it('says since when this service worker is the one here, and that it can keep notes', async () => {
    const phone = start({show: 'message'})
    const before = Date.now()
    await phone.fire('activate', {})
    const answer = await asked(phone)
    expect(answer).toEqual({since: expect.any(Number), ms: expect.any(Number)})
    expect(answer.since).toBeGreaterThanOrEqual(before)
  })

  it('takes over the pages without waiting for the browser’s cache', async () => {
    const claim = vi.fn(async () => {})
    await start({openCache: () => new Promise(() => {}), claim}).fire('activate', {})
    expect(claim).toHaveBeenCalledOnce()
  })

  it('counts only the time that the notes take, and takes two lists that ask at once for no failure', async () => {
    vi.useFakeTimers({now: 1_000_000})
    try {
      const phone = start({show: 'message'})
      const places = []
      phone.self.keptForNotifications.known = async () => [{}]
      phone.self.keptForNotifications.open = async () => {
        const mine = places.push(null)
        return {put: async (path, value) => {
          await new Promise(resolve => setTimeout(resolve, mine === 1 ? 50 : 20)) // the first one is slow, and gets over the second
          phone.stored.set(path, value)
        }, match: async path => {
          await new Promise(resolve => setTimeout(resolve, 20))
          return phone.stored.get(path)?.clone()
        }}
      }
      const first = asked(phone)
      await vi.advanceTimersByTimeAsync(20)
      const second = asked(phone)
      await vi.advanceTimersByTimeAsync(2000)
      expect(await Promise.all([first, second])).toEqual([{since: undefined, ms: 70}, {since: undefined, ms: 40}])
    } finally {
      vi.useRealTimers()
    }
    vi.useFakeTimers()
    try {
      let isStuck = false
      const phone = start({show: 'message', openCache: async cache => (isStuck ? new Promise(() => {}) : cache)})
      const place = await phone.self.keptForNotifications.open()
      Object.assign(phone.self.keptForNotifications, {known: async () => [{}], open: async () => place})
      isStuck = true
      const answer = asked(phone)
      await vi.advanceTimersByTimeAsync(2000)
      expect(await answer, 'the cache of the app hangs, and the notes don’t').toEqual({since: undefined, ms: 0})
    } finally {
      vi.useRealTimers()
    }
  })

  it('says why nothing can be kept, and names no day if it couldn’t note that', async () => {
    const phone = start({show: 'message'})
    phone.stored.set('/since', Response.json({at: 1})) // of the one before
    phone.stored.set = () => { throw new DOMException('Full', 'QuotaExceededError') }
    await phone.fire('activate', {})
    expect(await asked(phone)).toMatchObject({since: undefined, failure: 'QuotaExceededError'})
    phone.stored.set = () => { throw new Error('The browser’s storage doesn’t answer.') }
    expect(await asked(phone), 'achat’s own words, where a name says nothing').toMatchObject({failure: 'The browser’s storage doesn’t answer.'})
  })

  it('says why also if it can’t even be read, and that nothing is noted where nobody has chosen what to show', async () => {
    const phone = start({show: 'message'})
    phone.self.keptForNotifications.known = async () => { throw new DOMException('Unable to open database file on disk', 'UnknownError') }
    expect(await asked(phone)).toMatchObject({failure: 'UnknownError'})
    expect(await asked(start())).toMatchObject({failure: 'nothing is noted without a choice of what to show'})
  })

  it('notices if the browser says it kept something, and didn’t', async () => {
    const phone = start({show: 'message'})
    const set = phone.stored.set.bind(phone.stored)
    phone.stored.set = () => phone.stored
    expect(await asked(phone)).toMatchObject({failure: 'not kept'})
    set('/tried', Response.json({at: Date.now() - 1})) // from a time when it still did
    expect(await asked(phone)).toMatchObject({failure: 'not kept'})
  })
})

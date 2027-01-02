#!/usr/bin/env node
// Notifications from end to end, on this machine: the real Worker and D1 under `wrangler dev`,
// a fake push service, a real homeserver, and the real service worker in Chromium.
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {mkdtempSync, readdirSync, readFileSync, rmSync, statSync} from 'node:fs'
import {createServer} from 'node:http'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {chromium} from 'playwright'
import {createPhone, decrypt, readVapid} from '../worker/decrypt.testing.ts'
import {notify} from '../worker/matrixPush.ts'
import {createVapidKey, vapidPublicKey} from '../worker/webpush.ts'
import {headersFor} from './headers.mjs'
import {freePort, startHomeserver} from './homeserver.mjs'
import {startWorker, until} from './local-worker.mjs'
import {packedIn, packedName} from './packed.mjs'

const env = {...process.env, CI: '1', WRANGLER_SEND_METRICS: 'false'}
const dir = mkdtempSync(join(tmpdir(), 'achat-push-'))
const cleanups = [() => rmSync(dir, {recursive: true, force: true})]
const local = ['--local', '--persist-to', dir]
const step = text => console.log(`push-test: ${text}`)
const d1 = (...args) => execFileSync('pnpm', ['exec', 'wrangler', 'd1', ...args, ...local], {env, encoding: 'utf8', stdio: 'pipe'})
const sql = command => JSON.parse(d1('execute', 'DB', '--json', '--command', command))[0].results
const report = () => JSON.parse(execFileSync('node', ['scripts/push-report.mjs', ...local, '--json'], {env, encoding: 'utf8'}))[0]

const LIMIT_S = 240

/** Keeps every push it gets, and answers with `status`. */
const startPushService = async () => {
  const service = {status: 201, pushes: [], url: `http://localhost:${await freePort()}`}
  const server = createServer(async (request, response) => {
    const chunks = []
    for await (const chunk of request) chunks.push(chunk)
    service.pushes.push({headers: request.headers, body: new Uint8Array(Buffer.concat(chunks))})
    response.writeHead(service.status).end()
  }).listen(new URL(service.url).port)
  cleanups.push(() => server.close())
  return service
}

/** Has a real homeserver announce a message to `phone`, and returns what the phone would get.
 *  The gateway here is the Worker's own code, with a push service that keeps what it's sent:
 *  the deployed one rightly refuses to call anything on this machine. */
const pushFromHomeserver = async phone => {
  const ignored = 0
  const [port, vapid, calls, sent] = [await freePort(), await createVapidKey(), [], []]
  const gateway = createServer(async (request, response) => {
    const chunks = []
    for await (const chunk of request) chunks.push(chunk)
    const body = JSON.parse(Buffer.concat(chunks).toString())
    calls.push({path: request.url, body})
    const answer = await notify(body, vapid, 'https://achat.example', async (url, init) => {
      sent.push({url, body: init.body, urgency: init.headers.Urgency})
      return new Response(null, {status: 201})
    })
    response.writeHead(answer.status, {'content-type': 'application/json'}).end(JSON.stringify(answer.body))
  }).listen(port, '127.0.0.1')
  cleanups.push(() => gateway.close())

  const homeserver = await startHomeserver({ip_range_whitelist: ['127.0.0.1', '::1']})
  cleanups.push(homeserver.stop)
  const matrix = async (method, path, body, token) => {
    const response = await fetch(`${homeserver.url}/_matrix/client/v3/${path}`, {
      method, headers: {'content-type': 'application/json', ...(token && {authorization: `Bearer ${token}`})}, body: JSON.stringify(body),
    })
    assert.equal(response.status, 200, await response.clone().text())
    return response.json()
  }
  const register = async username => (await matrix('POST', 'register', {username, password: 'test-password', auth: {type: 'm.login.dummy'}})).access_token
  const [alice, bob, carol] = await Promise.all(['alice', 'bob', 'carol'].map(register))
  const {room_id: roomId} = await matrix('POST', 'createRoom', {preset: 'trusted_private_chat', is_direct: true, invite: ['@alice:localhost']}, bob)
  await matrix('POST', `join/${encodeURIComponent(roomId)}`, {}, alice)
  // As `notifications.register` in src/chat/notifications.ts does.
  const endpoint = 'https://web.push.apple.com/alice'
  const setPusher = format => matrix('POST', 'pushers/set', {
    kind: 'http', app_id: 'dev.achat.web', pushkey: phone.keys.p256dh, app_display_name: 'achat', device_display_name: 'achat', lang: 'en',
    data: {url: `http://127.0.0.1:${port}/_matrix/push/v1/notify`, format, endpoint, auth: phone.keys.auth},
  }, alice)
  await setPusher('event_id_only')
  const {event_id: eventId} = await matrix('PUT', `rooms/${encodeURIComponent(roomId)}/send/m.room.message/1`, {msgtype: 'm.text', body: 'the secret text'}, bob)
  await until('the homeserver to push', () => sent.length)

  const [{path, body}] = calls
  assert.equal(path, '/_matrix/push/v1/notify')
  assert.deepEqual([body.notification.devices[0].data.endpoint, body.notification.devices[0].data.auth], [endpoint, phone.keys.auth])
  // Not only “bob”, which now and then is part of a key or an id.
  assert.doesNotMatch(JSON.stringify(calls), /the secret text|@bob|"bob[": ]/)
  assert.equal(sent[0].url, endpoint)
  const payload = await decrypt(sent[0].body, phone)
  const {sentAt, ...ids} = JSON.parse(payload)
  assert.deepEqual(ids, {type: 'message', roomId, eventId, unread: 1})
  assert.ok(Math.abs(Date.now() - sentAt) < 60_000, `${sentAt}`)
  step('a real homeserver’s push reaches the phone, without who wrote it or what they said if it asked for that')

  await setPusher()
  const {room_id: group} = await matrix('POST', 'createRoom', {name: 'Bob’s birthday', preset: 'trusted_private_chat', invite: ['@alice:localhost', '@carol:localhost']}, bob)
  for (const member of [alice, carol]) await matrix('POST', `join/${encodeURIComponent(group)}`, {}, member)
  const {event_id: toGroup} = await matrix('PUT', `rooms/${encodeURIComponent(group)}/send/m.room.message/2`, {msgtype: 'm.text', body: 'to all of you'}, bob)
  const called = () => calls.find(({body}) => body.notification.event_id === toGroup)
  await until('the homeserver to push for the group', () => called() && sent.length === calls.length)
  assert.deepEqual([calls[0], called()].map(({body}) => body.notification.prio), ['high', 'low'])
  assert.deepEqual(new Set(sent.map(({urgency}) => urgency)), new Set(['high']))
  step('a message in a group is as urgent as one between two, though the homeserver says it isn’t')

  const read = async id => {
    const pushes = await Promise.all(sent.map(async ({body}) => decrypt(body, phone)))
    return pushes.find(push => JSON.parse(push).eventId === id)
  }
  const named = {type: 'message', roomId: group, threadId: null, unread: ignored, sentAt: ignored, sender: {id: '@bob:localhost', name: 'bob'}, room: 'Bob’s birthday'}
  const text = await read(toGroup)
  assert.deepEqual({...JSON.parse(text), unread: ignored, sentAt: ignored}, {...named, eventId: toGroup, event: {type: 'm.room.message', content: {msgtype: 'm.text', body: 'to all of you'}}})
  const sealed = {algorithm: 'm.megolm.v1.aes-sha2', session_id: 'session', ciphertext: 'AwgAEn'}
  const {event_id: toRead} = await matrix('PUT', `rooms/${encodeURIComponent(group)}/send/m.room.encrypted/3`, {...sealed, device_id: 'BOBSPHONE'}, bob)
  const encrypted = await until('the encrypted message', () => read(toRead))
  assert.deepEqual({...JSON.parse(encrypted), unread: ignored, sentAt: ignored}, {...named, eventId: toRead, event: {type: 'm.room.encrypted', content: sealed}})
  step('with who, where and the message, encrypted if it is')

  const relation = {rel_type: 'm.thread', event_id: toGroup, is_falling_back: true, 'm.in_reply_to': {event_id: toGroup}}
  const {event_id: toThread} = await matrix('PUT', `rooms/${encodeURIComponent(group)}/send/m.room.encrypted/4`, {...sealed, 'm.relates_to': relation}, bob)
  const inThread = await until('the message in the thread', () => read(toThread))
  assert.equal(JSON.parse(inThread).threadId, toGroup)
  step('and in which thread, also if it’s encrypted')

  // As src/chat/reactionRule.ts sets it up.
  await matrix('PUT', 'pushrules/global/override/dev.achat.reactions', {actions: ['notify'], conditions: [
    {kind: 'event_match', key: 'type', pattern: 'm.reaction'}, {kind: 'event_property_is', key: 'content.dev\\.achat\\.reacts_to', value: '@alice:localhost'}]}, alice)
  const {event_id: mine} = await matrix('PUT', `rooms/${encodeURIComponent(group)}/send/m.room.message/5`, {msgtype: 'm.text', body: 'I bring the boat'}, alice)
  const react = async (key, more) => (await matrix('PUT', `rooms/${encodeURIComponent(group)}/send/m.reaction/${key}`, {'m.relates_to': {rel_type: 'm.annotation', event_id: mine, key}, ...more}, bob)).event_id
  const silent = [await react('👀'), await react('🤔', {'dev.achat.reacts_to': '@carol:localhost'})]
  const loud = await react('👍', {'dev.achat.reacts_to': '@alice:localhost'})
  const reaction = await until('the reaction', () => read(loud))
  assert.deepEqual({...JSON.parse(reaction), unread: ignored, sentAt: ignored}, {type: 'message', roomId: group, eventId: loud, unread: ignored, sentAt: ignored, sender: named.sender, room: named.room,
    event: {type: 'm.reaction', content: {'m.relates_to': {event_id: mine, key: '👍'}, 'dev.achat.reacts_to': '@alice:localhost'}}})
  // The homeserver tells of what happens in this order.
  assert.ok(!calls.some(({body}) => silent.includes(body.notification.event_id)))
  step('a reaction reaches whom it says it’s for, and nobody hears of the others')
  return {payload, roomId, group, text, encrypted, inThread, reaction}
}

const run = async () => {
  const [phone, vapid, service] = [await createPhone(), await createVapidKey(), await startPushService()]
  const [url, fromHomeserver] = await Promise.all([
    startWorker(await freePort(), {VAPID_PRIVATE_KEY: JSON.stringify(vapid)}, dir).then(worker => { cleanups.push(worker.stop); return worker.url }),
    pushFromHomeserver(phone),
  ])
  const post = (path, body, origin = url) =>
    fetch(`${url}/push/test/${path}`, {method: 'POST', headers: {origin, 'content-type': 'application/json'}, body: JSON.stringify(body)})
  const cron = async (schedule = '') => {
    const before = service.pushes.length
    assert.equal(await (await fetch(`${url}/cdn-cgi/handler/scheduled?cron=${encodeURIComponent(schedule)}`)).text(), 'ok')
    return service.pushes.slice(before)
  }

  const home = await fetch(url)
  assert.match(home.headers.get('content-security-policy') ?? '', /default-src 'none'/)
  assert.match(await home.text(), /<div id="root">/)
  // What public/_headers says about files that never change must not have a browser keep that there is none.
  for (const path of ['/assets/index-gone1234.js', '/assets/sable_wasm_bg-gone1234.wasm', '/sw/gone.js', '/gone.png', '/no/such/page', '/merge']) {
    const {status, headers} = await fetch(url + path, {headers: {'sec-fetch-mode': 'navigate'}})
    assert.deepEqual([path, status, headers.get('cache-control')], [path, 404, 'no-store'])
  }
  const speechWorkers = readdirSync('dist/assets').filter(name => /^(worker-entry|streaming-decoder)/.test(name))
  assert.equal(speechWorkers.length, 2, 'the rules in public/_headers go by these names')
  for (const name of speechWorkers) {
    const policy = (await fetch(`${url}/assets/${name}`)).headers.get('content-security-policy')
    assert.match(policy, /default-src 'none'.*, connect-src 'self'$/, `${name} must reach nothing but this address`)
  }
  for (const start of ['smallerWorker-', 'colourWorker-']) {
    const found = readdirSync('dist/assets').filter(name => name.startsWith(start))
    assert.equal(found.length, 1, `and so does the one for ${start}`)
    assert.match((await fetch(`${url}/assets/${found[0]}`)).headers.get('content-security-policy'), /, connect-src 'none'$/)
  }
  // That a looser rule for one file leaves all others as they are, on Cloudflare's own software.
  const names = readdirSync('dist/assets')
  assert.equal(names.filter(name => name.startsWith('linkReader-')).length, 1, 'the rule in public/_headers goes by this name')
  for (const path of ['/', '/sw.js', ...names.filter(name => /\.js$/.test(name)).map(name => `/assets/${name}`)]) {
    assert.equal((await fetch(url + path)).headers.get('content-security-policy'), headersFor(path)['content-security-policy'], path)
  }
  step('only the worker for links may ask other addresses')
  const [engine, ...others] = packedIn('dist')
  assert.deepEqual([/^sable_wasm_bg-/.test(engine), others], [true, []], 'the Worker goes by this name')
  const packed = {'accept-encoding': 'br'}
  const came = await fetch(`${url}/assets/${engine}`, {headers: packed})
  assert.deepEqual(['content-type', 'content-encoding', 'content-length', 'cache-control', 'x-content-type-options'].map(name => came.headers.get(name)),
    ['application/wasm', 'br', String(statSync(`dist/assets/${packedName(engine)}`).size), 'public, max-age=31536000, immutable', 'nosniff'])
  assert.ok(Buffer.from(await came.arrayBuffer()).equals(readFileSync('src/engine/generated/sable_wasm_bg.wasm')), 'unpacked once, it’s the engine of engine/lock.json')
  assert.equal((await fetch(`${url}/assets/${engine}`, {headers: {...packed, 'if-none-match': came.headers.get('etag')}})).status, 304)
  step('the engine is uploaded compressed, and comes as it is')
  assert.deepEqual(await (await fetch(`${url}/push/key`)).json(), {publicKey: vapidPublicKey(vapid)})
  step('the app is still served with its security headers, beside the Worker')

  const deviceId = crypto.randomUUID()
  const enrolment = {deviceId, label: 'Test phone', subscription: {endpoint: 'https://web.push.apple.com/abc', keys: phone.keys}}
  assert.equal((await post('subscribe', enrolment, 'https://example.com')).status, 403)
  assert.equal((await post('subscribe', {...enrolment, subscription: {...enrolment.subscription, endpoint: `${service.url}/push`}})).status, 400)
  assert.equal((await post('subscribe', enrolment)).status, 200)
  step('only the app itself can subscribe, and only with a real push service')

  // Behind the Worker's back, because it rightly refuses this address.
  sql(`UPDATE push_test_devices SET endpoint = '${service.url}/push'`)
  const [push] = await cron()
  const {aud, sub, key} = await readVapid(push.headers.authorization)
  assert.deepEqual({aud, sub, key}, {aud: service.url, sub: url, key: vapidPublicKey(vapid)})
  assert.deepEqual([push.headers.ttl, push.headers.urgency, push.headers['content-encoding']], ['86400', 'high', 'aes128gcm'])
  const payload = await decrypt(push.body, phone)
  assert.deepEqual(Object.keys(JSON.parse(payload)), ['pingId', 'deviceId', 'sentAt'])
  step('the cron job sends a push the phone can decrypt')

  const reminder = {id: crypto.randomUUID(), at: Date.now() + 60_000}
  const remind = await fetch(`${url}/push/reminders/sync`, {method: 'POST', headers: {origin: url, 'content-type': 'application/json'},
    body: JSON.stringify({list: crypto.randomUUID(), revision: 1, reminders: [reminder], subscription: enrolment.subscription})})
  assert.equal(remind.status, 200)
  assert.deepEqual(await remind.json(), {devices: [enrolment.subscription.keys.p256dh]})
  sql(`UPDATE reminder_devices SET endpoint = '${service.url}/push'; UPDATE reminders SET endpoint = '${service.url}/push', due_at = 0`)
  const [reminderPush] = await cron('* * * * *')
  const reminderPayload = await decrypt(reminderPush.body, phone)
  assert.deepEqual(JSON.parse(reminderPayload), {type: 'reminder', id: reminder.id})
  assert.equal((await cron('* * * * *')).length, 0)
  step('a reminder wakes the phone once, without saying what about')

  const browser = await chromium.launch({channel: 'chromium'})
  cleanups.push(() => browser.close())
  const context = await browser.newContext()
  await context.grantPermissions(['notifications'], {origin: url})
  /** What the Worker says to each report from the service worker. */
  const answers = []
  context.on('response', response => { if (response.url() === `${url}/push/test/received`) answers.push(response.status()) })
  const page = await context.newPage()
  await page.goto(url)
  await page.evaluate(async () => { await navigator.serviceWorker.ready })
  // As code in an extension could. Whether a window gets loose or refuses, it must never come to asking the person.
  // An empty window and one of a `blob:` can ask, but not for the passkey that merges (scripts/merge-test.mjs).
  const asked = await page.evaluate(async paths => {
    const ask = place => {
      const answer = Promise.resolve(place.navigator.credentials.get({publicKey: {challenge: new Uint8Array(8), rpId: location.hostname, timeout: 1000}}))
        .then(() => 'asked', ({message}) => (/not enabled in this document/.test(message) ? 'forbidden' : `asked: ${message}`))
      return Promise.race([answer, new Promise(resolve => setTimeout(resolve, 3000, 'asked'))])
    }
    const isLoose = place => { try { return place.closed || place.origin !== origin } catch { return true } }
    const ready = async (place, path) => {
      const limit = Date.now() + 5000
      while (!isLoose(place) && !(place.location.pathname === path && place.document.readyState === 'complete') && Date.now() < limit) await new Promise(resolve => setTimeout(resolve, 20))
      return isLoose(place) ? 'loose' : ask(place)
    }
    const code = 'export default 1'
    const hash = [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(code)))].map(byte => byte.toString(16).padStart(2, '0')).join('')
    await (await caches.open('achat-extensions-v1')).put(`/extension/any/${hash}.js`, new Response(code))
    const frame = src => new Promise(resolve => {
      const element = Object.assign(document.createElement('iframe'), {onload: () => resolve(element.contentWindow), ...(src && {src})})
      document.body.append(element)
      setTimeout(resolve, 2000, element.contentWindow)
    })
    const blob = URL.createObjectURL(new Blob(['<p>'], {type: 'text/html'}))
    const found = {}
    for (const path of [...paths, `/extension/any/${hash}.js`, '/extension/none']) found[path] = await ready(open(path), path)
    for (const [name, src] of [['an empty frame'], ['a blob in a frame', blob], ['a frame of an extension', `/extension/any/${hash}.js`], ['a frame of an answer', '/push/key']]) {
      const place = await frame(src)
      found[name] = isLoose(place) ? 'loose' : await ask(place)
    }
    return found
  }, ['/none', '/assets/none.js', '/merge', '/push/none', '/push/key', '/claude/none', '/version.txt'])
  for (const [place, came] of Object.entries(asked)) assert.match(came, /^(loose|forbidden)$/, place)
  await Promise.all(context.pages().filter(open => open !== page).map(open => open.close()))
  step('neither a window at any address of ours nor a frame can be made to ask for a passkey')
  const devtools = await context.newCDPSession(page)
  // Chromium silently drops a push for a service worker that is still activating.
  const registered = new Promise(resolve => devtools.on('ServiceWorker.workerVersionUpdated', ({versions}) => {
    const active = versions.find(({status}) => status === 'activated')
    if (active) resolve(active.registrationId)
  }))
  await devtools.send('ServiceWorker.enable')
  const registrationId = await registered
  const deliver = data => devtools.send('ServiceWorker.deliverPushMessage', {origin: url, registrationId, data})
  // Chromium's own record of what it displayed: asked with getNotifications() just while it shows one, it forgets that (public/sw/onScreen.js).
  const [shown, closed] = [[], []]
  devtools.on('BackgroundService.backgroundServiceEventReceived', ({backgroundServiceEvent: {eventName, eventMetadata}}) => {
    const notification = Object.fromEntries(eventMetadata.map(({key, value}) => [key, value]))
    if (eventName === 'Notification displayed') shown.push(notification)
    if (eventName === 'Notification closed') closed.push(notification)
  })
  await devtools.send('BackgroundService.startObserving', {service: 'notifications'})
  await devtools.send('BackgroundService.setRecording', {service: 'notifications', shouldRecord: true})
  const nextShown = async what => {
    await until(what, () => shown.length)
    const {Title: title, Body: body} = shown.shift()
    return {title, body}
  }
  const waitingReports = () => page.evaluate(async () => (await (await caches.open('achat-push-reports-v1')).keys()).length)

  await deliver(payload)
  assert.match((await nextShown('the notification')).body, /^Test notification, sent at/)
  await until('the report to be sent', () => answers.length)
  assert.deepEqual(answers, [204])
  assert.ok(sql('SELECT received_at FROM push_test_pings')[0].received_at)
  await until('the sent report to be forgotten', async () => (await waitingReports()) === 0)
  await deliver('not json')
  assert.equal((await nextShown('a notification for a push nobody understands')).body, 'Something new.')
  step('the service worker shows it and reports it')

  await page.evaluate(async ({roomId, group}) => {
    const kept = await self.keptForNotifications.make()
    await kept.put('/rooms', new Response(JSON.stringify({[roomId]: {name: 'Dinner plans', encrypted: false}, [group]: {name: 'Birthday', encrypted: false}})))
    await kept.put('/show', new Response(JSON.stringify({show: 'message'})))
  }, fromHomeserver)
  // With the app closed, because the service worker takes the notification down again when it's open.
  await page.goto('about:blank')
  await deliver(fromHomeserver.payload)
  assert.deepEqual(await nextShown('the message notification'), {title: 'Dinner plans', body: 'New message'})
  await deliver(fromHomeserver.text)
  assert.deepEqual(await nextShown('the message itself'), {title: 'Birthday', body: 'bob: to all of you'})
  await deliver(fromHomeserver.encrypted)
  assert.deepEqual(await nextShown('one it has no key for'), {title: 'Birthday (2)', body: 'bob: to all of you\n\u200E \u200E \u200E \u200E New message'})
  await deliver(fromHomeserver.inThread)
  assert.deepEqual(await nextShown('the one in a thread'), {title: 'Thread in Birthday', body: 'New message from bob'})
  await deliver(fromHomeserver.reaction)
  assert.deepEqual(await nextShown('the reaction'), {title: 'Birthday', body: 'bob reacted 👍'})
  await page.goto(url)
  step('a message is announced under the name the phone has for the room, with those before it, and each thread apart')

  await page.evaluate(async ([id, roomId]) => {
    const notes = await caches.open('achat-reminders-v1')
    await notes.put('/reminders', new Response(JSON.stringify({[id]: {roomId, eventId: '$e', roomName: 'Dinner plans'}})))
  }, [reminder.id, fromHomeserver.roomId])
  await deliver(reminderPayload)
  assert.deepEqual(await nextShown('the reminder'), {title: 'Dinner plans', body: 'Reminder about a message'})
  step('a reminder is shown under the room’s name')

  const [second] = await cron()
  await context.setOffline(true)
  await deliver(await decrypt(second.body, phone))
  assert.match((await nextShown('the second notification')).body, /^Test notification, sent at/)
  await until('the report to be kept', async () => (await waitingReports()) === 1)
  assert.equal(report().arrived, 1)
  await context.setOffline(false)
  await page.evaluate(async () => (await navigator.serviceWorker.ready).active.postMessage('send-push-reports'))
  await until('the kept report to be sent', async () => (await waitingReports()) === 0)
  step('a report made offline is kept and sent later')
  assert.deepEqual(closed, [], 'a notification was taken down with the app closed')

  service.status = 410
  assert.equal((await cron()).length, 1)
  assert.equal((await cron()).length, 0)
  const {label, state, sent, arrived, missed, refused, losses, worstDelay} = report()
  assert.deepEqual({label, state, sent, arrived, missed, refused, losses: losses.map(({kind}) => kind)},
    {label: 'Test phone', state: 'subscription lost', sent: 2, arrived: 2, missed: 0, refused: 1, losses: ['refused']})
  assert.ok(worstDelay >= 0 && worstDelay < 60_000, `an odd delay: ${worstDelay}`)
  step('a dead subscription is recorded and left alone, and the report adds up')
}

const cleanUp = async () => {
  for (const cleanup of cleanups.reverse()) await cleanup()
}
setTimeout(() => {
  console.log(`push-test: FAIL (took over ${LIMIT_S}s)`)
  void cleanUp().finally(() => process.exit(1))
}, LIMIT_S * 1000).unref()
const error = await run().then(() => null, e => e)
if (error) console.error(error)
await cleanUp()
console.log(error ? 'push-test: FAIL' : 'push-test: PASS')
process.exit(error ? 1 : 0)

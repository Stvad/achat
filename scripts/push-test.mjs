#!/usr/bin/env node
// Notifications from end to end, on this machine: the real Worker and D1 under `wrangler dev`,
// a fake push service, a real homeserver, and the real service worker in Chromium.
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {mkdtempSync, readdirSync, rmSync} from 'node:fs'
import {createServer} from 'node:http'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {chromium} from 'playwright'
import {createPhone, decrypt, readVapid} from '../worker/decrypt.testing.ts'
import {notify} from '../worker/matrixPush.ts'
import {createVapidKey, vapidPublicKey} from '../worker/webpush.ts'
import {freePort, startHomeserver} from './homeserver.mjs'
import {startWorker, until} from './local-worker.mjs'

const env = {...process.env, CI: '1', WRANGLER_SEND_METRICS: 'false'}
const dir = mkdtempSync(join(tmpdir(), 'achat-push-'))
const cleanups = [() => rmSync(dir, {recursive: true, force: true})]
const step = text => console.log(`push-test: ${text}`)
const sql = command => JSON.parse(execFileSync('pnpm', ['exec', 'wrangler', 'd1', 'execute', 'DB', '--local', '--persist-to', dir, '--json', '--command', command],
  {env, encoding: 'utf8', stdio: 'pipe'}))[0].results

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
  assert.doesNotMatch(JSON.stringify(calls), /the secret text|bob/)
  assert.equal(sent[0].url, endpoint)
  const payload = await decrypt(sent[0].body, phone)
  assert.deepEqual(JSON.parse(payload), {type: 'message', roomId, eventId, unread: 1})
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
  const named = {type: 'message', roomId: group, unread: ignored, sender: {id: '@bob:localhost', name: 'bob'}, room: 'Bob’s birthday'}
  const text = await read(toGroup)
  assert.deepEqual({...JSON.parse(text), unread: ignored}, {...named, eventId: toGroup, event: {type: 'm.room.message', content: {msgtype: 'm.text', body: 'to all of you'}}})
  const sealed = {algorithm: 'm.megolm.v1.aes-sha2', session_id: 'session', ciphertext: 'AwgAEn'}
  const {event_id: toRead} = await matrix('PUT', `rooms/${encodeURIComponent(group)}/send/m.room.encrypted/3`, {...sealed, device_id: 'BOBSPHONE'}, bob)
  const encrypted = await until('the encrypted message', () => read(toRead))
  assert.deepEqual({...JSON.parse(encrypted), unread: ignored}, {...named, eventId: toRead, event: {type: 'm.room.encrypted', content: sealed}})
  step('with who, where and the message, encrypted if it is')
  return {payload, roomId, group, text, encrypted}
}

const run = async () => {
  const [phone, vapid, service] = [await createPhone(), await createVapidKey(), await startPushService()]
  const [url, fromHomeserver] = await Promise.all([
    startWorker(await freePort(), {VAPID_PRIVATE_KEY: JSON.stringify(vapid)}, dir).then(worker => { cleanups.push(worker.stop); return worker.url }),
    pushFromHomeserver(phone),
  ])
  const sync = (body, origin = url) =>
    fetch(`${url}/push/reminders/sync`, {method: 'POST', headers: {origin, 'content-type': 'application/json'}, body: JSON.stringify(body)})
  const minute = async () => {
    const before = service.pushes.length
    assert.equal(await (await fetch(`${url}/cdn-cgi/handler/scheduled?cron=${encodeURIComponent('* * * * *')}`)).text(), 'ok')
    return service.pushes.slice(before)
  }

  const [home, unknown] = await Promise.all([fetch(url), fetch(`${url}/no/such/page`, {headers: {'sec-fetch-mode': 'navigate'}})])
  for (const response of [home, unknown]) {
    assert.match(response.headers.get('content-security-policy') ?? '', /default-src 'none'/)
    assert.match(await response.text(), /<div id="root">/)
  }
  const speechWorkers = readdirSync('dist/assets').filter(name => /^(worker-entry|streaming-decoder)/.test(name))
  assert.equal(speechWorkers.length, 2, 'the rules in public/_headers go by these names')
  for (const name of speechWorkers) {
    const policy = (await fetch(`${url}/assets/${name}`)).headers.get('content-security-policy')
    assert.match(policy, /default-src 'none'.*, connect-src 'self'$/, `${name} must reach nothing but this address`)
  }
  assert.deepEqual(await (await fetch(`${url}/push/key`)).json(), {publicKey: vapidPublicKey(vapid)})
  step('the app is still served with its security headers, beside the Worker')

  const reminder = {id: crypto.randomUUID(), at: Date.now() + 60_000}
  const list = {list: crypto.randomUUID(), revision: 1, reminders: [reminder], subscription: {endpoint: 'https://web.push.apple.com/abc', keys: phone.keys}}
  assert.equal((await sync(list, 'https://example.com')).status, 403)
  assert.equal((await sync({...list, subscription: {...list.subscription, endpoint: `${service.url}/push`}})).status, 400)
  const answer = await sync(list)
  assert.equal(answer.status, 200)
  assert.deepEqual(await answer.json(), {devices: [phone.keys.p256dh]})
  step('only the app itself can ask to be woken, and only through a real push service')

  // Behind the Worker's back, because it rightly refuses this address.
  const redirectAndMakeDue = () =>
    sql(`UPDATE reminder_devices SET endpoint = '${service.url}/push'; UPDATE reminders SET endpoint = '${service.url}/push', due_at = 0`)
  redirectAndMakeDue()
  const [push] = await minute()
  const {aud, sub, key} = await readVapid(push.headers.authorization)
  assert.deepEqual({aud, sub, key}, {aud: service.url, sub: url, key: vapidPublicKey(vapid)})
  assert.deepEqual([push.headers.ttl, push.headers.urgency, push.headers['content-encoding']], ['604800', 'high', 'aes128gcm'])
  const reminderPayload = await decrypt(push.body, phone)
  assert.deepEqual(JSON.parse(reminderPayload), {type: 'reminder', id: reminder.id})
  assert.equal((await minute()).length, 0)
  step('a reminder wakes the phone once, without saying what about')

  service.status = 410
  const other = {...list, list: crypto.randomUUID(), reminders: [{...reminder, id: crypto.randomUUID()}]}
  assert.equal((await sync(other)).status, 200)
  redirectAndMakeDue()
  assert.equal((await minute()).length, 1)
  assert.deepEqual(sql('SELECT list FROM reminder_devices'), [{list: list.list}])
  step('a dead subscription is forgotten')

  const browser = await chromium.launch({channel: 'chromium'})
  cleanups.push(() => browser.close())
  const context = await browser.newContext()
  await context.grantPermissions(['notifications'], {origin: url})
  const page = await context.newPage()
  await page.goto(url)
  await page.evaluate(async () => { await navigator.serviceWorker.ready })
  const devtools = await context.newCDPSession(page)
  // Chromium silently drops a push for a service worker that is still activating.
  const registered = new Promise(resolve => devtools.on('ServiceWorker.workerVersionUpdated', ({versions}) => {
    const active = versions.find(({status}) => status === 'activated')
    if (active) resolve(active.registrationId)
  }))
  await devtools.send('ServiceWorker.enable')
  const registrationId = await registered
  const deliver = data => devtools.send('ServiceWorker.deliverPushMessage', {origin: url, registrationId, data})
  // Chromium's own record of what it displayed: getNotifications() sometimes leaves out one that is on screen.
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

  await deliver('not json')
  assert.equal((await nextShown('a notification for a push nobody understands')).body, 'Something new.')
  step('the service worker shows a notification for every push')

  await page.evaluate(async ({roomId, group}) => {
    const kept = await caches.open('achat-room-names-v1')
    await kept.put('/rooms', new Response(JSON.stringify({[roomId]: {name: 'Dinner plans', direct: false, encrypted: false}, [group]: {name: 'Birthday', direct: false, encrypted: false}})))
    await kept.put('/show', new Response(JSON.stringify({show: 'message'})))
  }, fromHomeserver)
  // With the app closed, because the service worker takes the notification down again when it's open.
  await page.goto('about:blank')
  await deliver(fromHomeserver.payload)
  assert.deepEqual(await nextShown('the message notification'), {title: 'Dinner plans', body: 'New message'})
  await deliver(fromHomeserver.text)
  assert.deepEqual(await nextShown('the message itself'), {title: 'Birthday', body: 'bob: to all of you'})
  await deliver(fromHomeserver.encrypted)
  assert.deepEqual(await nextShown('one it has no key for'), {title: 'Birthday', body: 'bob: to all of you\nNew message from bob'})
  await page.goto(url)
  step('a message is announced under the name the phone has for the room, with those before it')

  await page.evaluate(async ([id, roomId]) => {
    const notes = await caches.open('achat-reminders-v1')
    await notes.put('/reminders', new Response(JSON.stringify({[id]: {roomId, eventId: '$e', roomName: 'Dinner plans'}})))
  }, [reminder.id, fromHomeserver.roomId])
  await deliver(reminderPayload)
  assert.deepEqual(await nextShown('the reminder'), {title: 'Dinner plans', body: 'Reminder about a message'})
  step('a reminder is shown under the room’s name')

  assert.deepEqual(closed, [], 'a notification was taken down with the app closed')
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

#!/usr/bin/env node
// Notifications from end to end, on this machine: the real Worker and D1 under `wrangler dev`,
// a fake push service, a real homeserver, and the real service worker in Chromium.
import assert from 'node:assert/strict'
import {execFileSync, spawn} from 'node:child_process'
import {mkdtempSync, readdirSync, rmSync, writeFileSync} from 'node:fs'
import {createServer} from 'node:http'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {chromium} from 'playwright'
import {createPhone, decrypt, readVapid} from '../worker/decrypt.testing.ts'
import {notify} from '../worker/matrixPush.ts'
import {createVapidKey, vapidPublicKey} from '../worker/webpush.ts'
import {freePort, startHomeserver} from './homeserver.mjs'

const env = {...process.env, CI: '1', WRANGLER_SEND_METRICS: 'false'}
const dir = mkdtempSync(join(tmpdir(), 'achat-push-'))
const cleanups = [() => rmSync(dir, {recursive: true, force: true})]
const local = ['--local', '--persist-to', dir]
const step = text => console.log(`push-test: ${text}`)
const d1 = (...args) => execFileSync('pnpm', ['exec', 'wrangler', 'd1', ...args, ...local], {env, encoding: 'utf8', stdio: 'pipe'})
const sql = command => JSON.parse(d1('execute', 'DB', '--json', '--command', command))[0].results
const report = () => JSON.parse(execFileSync('node', ['scripts/push-report.mjs', ...local, '--json'], {env, encoding: 'utf8'}))[0]

/** CI machines are slow, and the browser tests run at the same time. */
const PATIENCE = process.env.CI ? 4 : 1
const LIMIT_S = 60 * PATIENCE
const until = async (what, check, ms = 15_000) => {
  const deadline = Date.now() + ms * PATIENCE
  for (;;) {
    const value = await check()
    if (value) return value
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${what}`)
    await new Promise(resolve => setTimeout(resolve, 100))
  }
}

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

const startWorker = async vapid => {
  const secrets = join(dir, 'secrets.env')
  writeFileSync(secrets, `VAPID_PRIVATE_KEY='${JSON.stringify(vapid)}'\n`)
  d1('migrations', 'apply', 'DB')
  const [port, inspector] = [await freePort(), await freePort()]
  const child = spawn('node_modules/.bin/wrangler', ['dev', ...local, '--ip', '127.0.0.1', '--port', port, '--inspector-port', inspector,
    '--env-file', secrets, '--show-interactive-dev-session=false'], {env, stdio: ['ignore', 'pipe', 'pipe']})
  cleanups.push(() => child.kill())
  let log = ''
  child.stdout.on('data', chunk => (log += chunk))
  child.stderr.on('data', chunk => (log += chunk))
  const url = `http://localhost:${port}`
  await until('wrangler dev', () => {
    if (child.exitCode !== null) throw new Error(`wrangler dev stopped:\n${log}`)
    return fetch(`${url}/push/key`).then(response => response.ok, () => false)
  }).catch(error => { throw new Error(`${error.message}\n${log}`) })
  return url
}

/** Has a real homeserver announce a message to `phone`, and returns what the phone would get.
 *  The gateway here is the Worker's own code, with a push service that keeps what it's sent:
 *  the deployed one rightly refuses to call anything on this machine. */
const pushFromHomeserver = async phone => {
  const [port, vapid, calls, sent] = [await freePort(), await createVapidKey(), [], []]
  const gateway = createServer(async (request, response) => {
    const chunks = []
    for await (const chunk of request) chunks.push(chunk)
    const body = JSON.parse(Buffer.concat(chunks).toString())
    calls.push({path: request.url, body})
    const answer = await notify(body, vapid, 'https://achat.example', async (url, init) => {
      sent.push({url, body: init.body})
      return new Response(null, {status: 201})
    })
    response.writeHead(answer.status, {'content-type': 'application/json'}).end(JSON.stringify(answer.body))
  }).listen(port, '127.0.0.1')
  cleanups.push(() => gateway.close())

  const homeserver = await startHomeserver("ip_range_whitelist: ['127.0.0.1', '::1']")
  cleanups.push(homeserver.stop)
  const matrix = async (method, path, body, token) => {
    const response = await fetch(`${homeserver.url}/_matrix/client/v3/${path}`, {
      method, headers: {'content-type': 'application/json', ...(token && {authorization: `Bearer ${token}`})}, body: JSON.stringify(body),
    })
    assert.equal(response.status, 200, await response.clone().text())
    return response.json()
  }
  const register = async username => (await matrix('POST', 'register', {username, password: 'test-password', auth: {type: 'm.login.dummy'}})).access_token
  const [alice, bob] = await Promise.all([register('alice'), register('bob')])
  const {room_id: roomId} = await matrix('POST', 'createRoom', {preset: 'trusted_private_chat', is_direct: true, invite: ['@alice:localhost']}, bob)
  await matrix('POST', `join/${encodeURIComponent(roomId)}`, {}, alice)
  // As `notifications.register` in src/chat/matrixChat.ts does.
  const endpoint = 'https://web.push.apple.com/alice'
  await matrix('POST', 'pushers/set', {
    kind: 'http', app_id: 'dev.achat.web', pushkey: phone.keys.p256dh, app_display_name: 'achat', device_display_name: 'achat', lang: 'en',
    data: {url: `http://127.0.0.1:${port}/_matrix/push/v1/notify`, format: 'event_id_only', endpoint, auth: phone.keys.auth},
  }, alice)
  const {event_id: eventId} = await matrix('PUT', `rooms/${encodeURIComponent(roomId)}/send/m.room.message/1`, {msgtype: 'm.text', body: 'the secret text'}, bob)
  await until('the homeserver to push', () => sent.length)

  const [{path, body}] = calls
  assert.equal(path, '/_matrix/push/v1/notify')
  assert.deepEqual([body.notification.devices[0].data.endpoint, body.notification.devices[0].data.auth], [endpoint, phone.keys.auth])
  assert.doesNotMatch(JSON.stringify(calls), /the secret text|bob/)
  assert.equal(sent[0].url, endpoint)
  const payload = await decrypt(sent[0].body, phone)
  assert.deepEqual(JSON.parse(payload), {type: 'message', roomId, eventId, unread: 1})
  step('a real homeserver’s push reaches the phone, without who wrote it or what they said')
  return {payload, roomId}
}

const run = async () => {
  const [phone, vapid, service] = [await createPhone(), await createVapidKey(), await startPushService()]
  const [url, fromHomeserver] = await Promise.all([startWorker(vapid), pushFromHomeserver(phone)])
  const post = (path, body, origin = url) =>
    fetch(`${url}/push/test/${path}`, {method: 'POST', headers: {origin, 'content-type': 'application/json'}, body: JSON.stringify(body)})
  const cron = async (schedule = '') => {
    const before = service.pushes.length
    assert.equal(await (await fetch(`${url}/cdn-cgi/handler/scheduled?cron=${encodeURIComponent(schedule)}`)).text(), 'ok')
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
  assert.equal(remind.status, 204)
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

  await page.evaluate(async roomId => {
    const names = await caches.open('achat-room-names-v1')
    await names.put('/room-names', new Response(JSON.stringify({[roomId]: 'Dinner plans'})))
  }, fromHomeserver.roomId)
  // With the app closed, because the service worker takes the notification down again when it's open.
  await page.goto('about:blank')
  await deliver(fromHomeserver.payload)
  assert.deepEqual(await nextShown('the message notification'), {title: 'Dinner plans', body: 'New message'})
  await page.goto(url)
  step('a message is announced under the room’s name, which only the phone knows')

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

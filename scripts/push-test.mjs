#!/usr/bin/env node
// The notification test from end to end, on this machine: the real Worker and D1 under
// `wrangler dev`, a fake push service, and the real service worker in Chromium.
import assert from 'node:assert/strict'
import {execFileSync, spawn} from 'node:child_process'
import {mkdtempSync, rmSync, writeFileSync} from 'node:fs'
import {createServer} from 'node:http'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {chromium} from 'playwright'
import {createPhone, decrypt, readVapid} from '../worker/decrypt.testing.ts'
import {createVapidKey, vapidPublicKey} from '../worker/webpush.ts'
import {freePort} from './homeserver.mjs'

const env = {...process.env, CI: '1', WRANGLER_SEND_METRICS: 'false'}
const dir = mkdtempSync(join(tmpdir(), 'achat-push-'))
const cleanups = [() => rmSync(dir, {recursive: true, force: true})]
const local = ['--local', '--persist-to', dir]
const step = text => console.log(`push-test: ${text}`)
const d1 = (...args) => execFileSync('pnpm', ['exec', 'wrangler', 'd1', ...args, ...local], {env, encoding: 'utf8', stdio: 'pipe'})
const sql = command => JSON.parse(d1('execute', 'DB', '--json', '--command', command))[0].results
const report = () => JSON.parse(execFileSync('node', ['scripts/push-report.mjs', ...local, '--json'], {env, encoding: 'utf8'}))[0]

const until = async (what, check, ms = 15_000) => {
  const deadline = Date.now() + ms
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

const run = async () => {
  const [phone, vapid, service] = [await createPhone(), await createVapidKey(), await startPushService()]
  const url = await startWorker(vapid)
  const post = (path, body, origin = url) =>
    fetch(`${url}/push/test/${path}`, {method: 'POST', headers: {origin, 'content-type': 'application/json'}, body: JSON.stringify(body)})
  const cron = async () => {
    const before = service.pushes.length
    assert.equal(await (await fetch(`${url}/cdn-cgi/handler/scheduled`)).text(), 'ok')
    return service.pushes.slice(before)
  }

  const [home, unknown] = await Promise.all([fetch(url), fetch(`${url}/no/such/page`, {headers: {'sec-fetch-mode': 'navigate'}})])
  for (const response of [home, unknown]) {
    assert.match(response.headers.get('content-security-policy') ?? '', /default-src 'none'/)
    assert.match(await response.text(), /<div id="root">/)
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
  const shown = () => page.evaluate(async () => (await (await navigator.serviceWorker.ready).getNotifications()).map(({body}) => body))
  const waitingReports = () => page.evaluate(async () => (await (await caches.open('achat-push-reports-v1')).keys()).length)

  await deliver(payload)
  await until('the notification', async () => (await shown()).some(body => /^Test notification, sent at/.test(body)))
  await until('the report to be sent', async () => sql('SELECT received_at FROM push_test_pings')[0].received_at)
  assert.equal(await waitingReports(), 0)
  await deliver('not json')
  await until('a notification for a push nobody understands', async () => (await shown()).includes('Something new.'))
  step('the service worker shows it and reports it')

  const [second] = await cron()
  await context.setOffline(true)
  await deliver(await decrypt(second.body, phone))
  await until('the second notification', async () => (await shown()).length === 3)
  await until('the report to be kept', async () => (await waitingReports()) === 1)
  assert.equal(report().arrived, 1)
  await context.setOffline(false)
  await page.evaluate(async () => (await navigator.serviceWorker.ready).active.postMessage('send-push-reports'))
  await until('the kept report to be sent', async () => (await waitingReports()) === 0)
  step('a report made offline is kept and sent later')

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
  console.log('push-test: FAIL (took over 60s)')
  void cleanUp().finally(() => process.exit(1))
}, 60_000).unref()
const error = await run().then(() => null, e => e)
if (error) console.error(error)
await cleanUp()
console.log(error ? 'push-test: FAIL' : 'push-test: PASS')
process.exit(error ? 1 : 0)

#!/usr/bin/env node
// Drives the built app in real browsers against a throwaway Matrix server, with another
// Matrix client on the far end, so encryption is tested for real rather than mocked.
//   node scripts/browser-test.mjs [chromium|webkit]... [--shots <dir>]
import assert from 'node:assert/strict'
import {createReadStream, existsSync, readFileSync, statSync} from 'node:fs'
import {createServer} from 'node:http'
import {extname, join} from 'node:path'
import {parseArgs} from 'node:util'
import * as playwright from 'playwright'
import * as sdk from 'matrix-js-sdk'
import {freePort, startHomeserver} from './homeserver.mjs'

const {values, positionals} = parseArgs({allowPositionals: true, options: {shots: {type: 'string'}}})
const browsers = positionals.length ? positionals : ['chromium', 'webkit']
// The SDK also logs through a global logger that ignores this one.
for (const method of ['log', 'debug', 'info', 'warn', 'trace']) {
  const original = console[method]
  console[method] = (...args) => typeof args[0] === 'string' && /^(\[(chromium|webkit)\]|browser-test:)/.test(args[0]) && original(...args)
}
const silent = {trace() {}, debug() {}, info() {}, warn() {}, error() {}, getChild: () => silent}
const PASSWORD = 'test-password'

const until = async (what, check, ms = 10_000) => {
  const deadline = Date.now() + ms
  for (;;) {
    const value = await check()
    if (value) return value
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${what}`)
    await new Promise(resolve => setTimeout(resolve, 100))
  }
}

// Serves dist/ with the production headers, so a CSP that breaks the app fails here. The only
// change is letting the page reach the test homeserver.
const serveApp = async homeserver => {
  const csp = /Content-Security-Policy: (.*)/.exec(readFileSync('public/_headers', 'utf8'))[1]
    .replace('connect-src', `connect-src ${homeserver}`)
  const types = {'.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.wasm': 'application/wasm', '.svg': 'image/svg+xml',
    '.png': 'image/png', '.webmanifest': 'application/manifest+json'}
  const port = await freePort()
  const server = createServer((request, response) => {
    const {pathname} = new URL(request.url, 'http://x')
    const wanted = join('dist', pathname)
    const file = pathname !== '/' && existsSync(wanted) && statSync(wanted).isFile() ? wanted : 'dist/index.html'
    response.writeHead(200, {'content-type': types[extname(file)] ?? 'application/octet-stream', 'content-security-policy': csp})
    createReadStream(file).pipe(response)
  }).listen(port, '127.0.0.1')
  return {url: `http://localhost:${port}`, stop: () => server.close()}
}

const device = async (homeserver, user, {register = false} = {}) => {
  let secret
  const anonymous = sdk.createClient({baseUrl: homeserver, logger: silent})
  const login = register
    ? await anonymous.registerRequest({username: user, password: PASSWORD, auth: {type: 'm.login.dummy'}})
    : await anonymous.loginRequest({type: 'm.login.password', identifier: {type: 'm.id.user', user}, password: PASSWORD})
  const client = sdk.createClient({
    baseUrl: homeserver, userId: login.user_id, deviceId: login.device_id, accessToken: login.access_token,
    logger: silent,
    cryptoCallbacks: {
      cacheSecretStorageKey: (id, _info, key) => (secret = [id, key]),
      getSecretStorageKey: async ({keys}) => (secret && secret[0] in keys ? secret : null),
    },
  })
  await client.initRustCrypto({useIndexedDB: false})
  await client.startClient()
  await until('first sync', () => client.isInitialSyncComplete())
  return client
}

const setUpRecovery = async (client, user) => {
  const crypto = client.getCrypto()
  await crypto.bootstrapCrossSigning({
    authUploadDeviceSigningKeys: request => request({type: 'm.login.password', identifier: {type: 'm.id.user', user}, password: PASSWORD}),
  })
  const key = await crypto.createRecoveryKeyFromPassphrase()
  await crypto.bootstrapSecretStorage({createSecretStorageKey: async () => key, setupNewKeyBackup: true})
  return key.encodedPrivateKey
}

const encryption = {type: 'm.room.encryption', state_key: '', content: {algorithm: 'm.megolm.v1.aes-sha2'}}

const scenario = async (name, homeserver, app) => {
  const step = text => console.log(`[${name}] ${text}`)
  const [alice, bob] = await Promise.all([device(homeserver, `alice-${name}`, {register: true}), device(homeserver, `bob-${name}`, {register: true})])
  const recoveryKey = await setUpRecovery(alice, `alice-${name}`)
  const {room_id: roomId} = await alice.createRoom({name: 'Secret plans', invite: [bob.getUserId()], initial_state: [encryption]})
  await bob.joinRoom(roomId)
  await until('Bob to see Alice', () => bob.getRoom(roomId)?.getJoinedMemberCount() === 2)
  await bob.sendTextMessage(roomId, 'written before achat existed')
  await until('Alice’s first device to read it', () => alice.getRoom(roomId)?.getLiveTimeline().getEvents()
    .some(e => e.getContent().body === 'written before achat existed'))
  // Asked over HTTP because the SDK answers from a cache. It waits up to 10s before uploading.
  await until('the key backup', async () => {
    const response = await fetch(`${homeserver}/_matrix/client/v3/room_keys/version`, {headers: {Authorization: `Bearer ${alice.getAccessToken()}`}})
    return (await response.json()).count > 0
  }, 15_000)
  alice.stopClient()

  const browser = await playwright[name].launch()
  const problems = []
  try {
    const context = await browser.newContext({viewport: {width: 390, height: 844}, hasTouch: true, isMobile: true})
    const page = await context.newPage()
    page.setDefaultTimeout(10_000)
    page.on('pageerror', error => problems.push(`page error: ${error.message}`))
    // Taking a screenshot injects a style that WebKit reports as blocked.
    if (!values.shots) page.on('console', message => /Content.Security.Policy|Refused to/i.test(message.text()) && problems.push(message.text()))
    const shot = async label => values.shots && page.screenshot({path: join(values.shots, `${name}-${label}.png`)})

    await page.goto(app)
    await page.getByLabel('Server').fill(homeserver)
    await page.getByRole('button', {name: 'Continue'}).click()
    await page.getByLabel('Username').fill(`alice-${name}`)
    await page.getByLabel('Password').fill(PASSWORD)
    await shot('sign-in')
    await page.getByRole('button', {name: 'Sign in'}).click()

    await page.getByRole('link', {name: /Secret plans/}).click()
    await page.getByText('Can’t decrypt this yet').waitFor()
    step('a new device can’t read old messages')
    await page.getByRole('link', {name: 'Back to rooms'}).click()

    await page.getByRole('button', {name: 'Enter recovery key'}).click()
    await page.getByLabel('Recovery key or passphrase').fill('wrong key')
    await page.getByRole('button', {name: 'Unlock'}).click()
    await page.getByText('doesn’t match this account').waitFor()
    await page.getByLabel('Recovery key or passphrase').fill(recoveryKey)
    await page.getByRole('button', {name: 'Unlock'}).click()
    await page.getByText('Unlock your encrypted history').or(page.getByLabel('Recovery key or passphrase')).waitFor({state: 'detached'})
    await shot('rooms')
    await page.getByRole('link', {name: /Secret plans/}).click()
    await page.getByRole('listitem').getByText('written before achat existed').waitFor()
    step('the recovery key unlocks them')

    await page.getByLabel('Message', {exact: true}).fill('hello from achat')
    await page.getByRole('button', {name: 'Send'}).click()
    const received = await until('Bob to read achat’s message', () => bob.getRoom(roomId).getLiveTimeline().getEvents()
      .find(e => e.getContent().body === 'hello from achat'))
    assert.equal(received.getWireType(), 'm.room.encrypted')
    const {event_id: replyId} = await bob.sendTextMessage(roomId, 'got it, see https://example.com')
    await page.getByRole('link', {name: 'https://example.com'}).waitFor()
    await bob.sendEvent(roomId, 'm.room.message', {
      msgtype: 'm.text', body: '* fixed typo', 'm.new_content': {msgtype: 'm.text', body: 'fixed typo'},
      'm.relates_to': {rel_type: 'm.replace', event_id: replyId},
    })
    await bob.sendEvent(roomId, 'm.reaction', {'m.relates_to': {rel_type: 'm.annotation', event_id: received.getId(), key: '🎉'}})
    await page.getByRole('listitem').getByText('fixed typo').waitFor()
    await page.getByText('🎉 1').waitFor()
    step('messages, edits and reactions work both ways, encrypted')

    await page.getByLabel('Attach a file').setInputFiles('public/icon-192.png')
    const image = page.getByRole('img', {name: 'icon-192.png'})
    await image.waitFor()
    await until('the image to draw', () => image.evaluate(element => element.naturalWidth === 192))
    const sent = await until('Bob to get the file', () => bob.getRoom(roomId).getLiveTimeline().getEvents()
      .find(e => e.getContent().msgtype === 'm.image'))
    assert.ok(sent.getContent().file?.key && !sent.getContent().url, 'the file must be encrypted')
    step('files are sent encrypted, and decrypt')
    await shot('room')

    await page.reload()
    await page.getByRole('listitem').getByText('hello from achat').waitFor()
    await page.evaluate(() => navigator.serviceWorker.ready)
    step('a reload keeps the session and keys')

    if (name === 'chromium') {
      await page.reload() // now controlled by the service worker, so the shell gets cached
      await page.getByRole('listitem').getByText('hello from achat').waitFor()
      await context.setOffline(true)
      await page.reload()
      await page.getByText('Loading your rooms').or(page.getByRole('listitem').getByText('hello from achat')).first().waitFor()
      await context.setOffline(false)
      step('the app opens offline')
      await page.getByRole('link', {name: 'Back to rooms'}).waitFor()
    }

    await page.getByRole('link', {name: 'Back to rooms'}).click()
    page.once('dialog', dialog => dialog.accept())
    await page.getByRole('button', {name: 'Sign out'}).click()
    await page.getByLabel('Server').waitFor()
    const left = await page.evaluate(async () => ({session: localStorage.getItem('achat.session'), databases: (await indexedDB.databases()).map(d => d.name)}))
    assert.deepEqual(left, {session: null, databases: []})
    step('signing out leaves no keys or messages behind')
    assert.deepEqual(problems, [])
  } catch (error) {
    const page = browser.contexts()[0]?.pages()[0]
    if (page) console.error(`[${name}] page said:\n${await page.locator('body').innerText().catch(() => '')}\n${problems.join('\n')}`)
    if (page && values.shots) await page.screenshot({path: join(values.shots, `${name}-failure.png`)})
    throw error
  } finally {
    bob.stopClient()
    await browser.close()
  }
}

const homeserver = await startHomeserver()
setTimeout(() => {
  console.log('browser-test: FAIL (took over 90s)')
  homeserver.stop()
  process.exit(1)
}, 90_000).unref()
const app = await serveApp(homeserver.url)
const results = await Promise.allSettled(browsers.map(name => scenario(name, homeserver.url, app.url)))
app.stop()
homeserver.stop()
results.forEach((result, i) => result.status === 'rejected' && console.error(`[${browsers[i]}] FAILED`, result.reason))
const failed = results.some(result => result.status === 'rejected')
console.log(failed ? 'browser-test: FAIL' : 'browser-test: PASS')
process.exit(failed ? 1 : 0)

#!/usr/bin/env node
// Drives the built app in real browsers against a throwaway Matrix server, with another
// Matrix client on the far end, so encryption is tested for real rather than mocked.
//   node scripts/browser-test.mjs [chromium|webkit]... [--shots <dir>]
import assert from 'node:assert/strict'
import {createReadStream, existsSync, readFileSync, statSync} from 'node:fs'
import {createServer, request as forward} from 'node:http'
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
    if (pathname === '/push/key') return response.writeHead(200).end(JSON.stringify({publicKey: 'test'}))
    const wanted = join('dist', pathname)
    const file = pathname !== '/' && existsSync(wanted) && statSync(wanted).isFile() ? wanted : 'dist/index.html'
    response.writeHead(200, {'content-type': types[extname(file)] ?? 'application/octet-stream', 'content-security-policy': csp})
    createReadStream(file).pipe(response)
  }).listen(port, '127.0.0.1')
  return {url: `http://localhost:${port}`, stop: () => server.close()}
}

// Stands between the page and the homeserver, because the page's requests come from a worker,
// where the test can't reach them.
const startGate = async homeserver => {
  const port = await freePort()
  const gate = {url: `http://localhost:${port}`, token: '', pagesAsked: 0, pushersSet: 0, sendsToRefuse: 0, held: null, stop: () => server.close(),
    /** Lets one page of history through, then keeps the next ones until the returned function is called. */
    holdSecondPage: () => {
      let release
      gate.pagesAsked = 0
      gate.held = new Promise(resolve => (release = resolve))
      return release
    }}
  const server = createServer(async (incoming, response) => {
    gate.token = /^Bearer (.+)/.exec(incoming.headers.authorization ?? '')?.[1] ?? gate.token
    if (/\/pushers\/set/.test(incoming.url)) gate.pushersSet++
    if (gate.sendsToRefuse > 0 && incoming.method === 'PUT' && /\/send\//.test(incoming.url)) {
      gate.sendsToRefuse--
      incoming.resume()
      return response.writeHead(429, {'content-type': 'application/json', 'access-control-allow-origin': '*'})
        .end(JSON.stringify({errcode: 'M_LIMIT_EXCEEDED', error: 'Too Many Requests', retry_after_ms: 200}))
    }
    if (/\/messages\?/.test(incoming.url)) {
      if (++gate.pagesAsked > 1) await gate.held
    }
    const outgoing = forward(new URL(incoming.url, homeserver), {method: incoming.method, headers: incoming.headers}, answer => {
      response.writeHead(answer.statusCode, answer.headers)
      answer.pipe(response)
    })
    outgoing.on('error', () => response.destroy())
    response.on('close', () => outgoing.destroy())
    incoming.pipe(outgoing)
  }).listen(port, '127.0.0.1')
  return gate
}

const post = (url, token, body = {}) => fetch(url, {method: 'POST', headers: token ? {Authorization: `Bearer ${token}`} : {}, body: JSON.stringify(body)})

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

const plainText = (client, roomId, body) => fetch(`${client.baseUrl}/_matrix/client/v3/rooms/${roomId}/send/m.room.message/${crypto.randomUUID()}`, {
  method: 'PUT', headers: {Authorization: `Bearer ${client.getAccessToken()}`}, body: JSON.stringify({msgtype: 'm.text', body}),
})

const setUpRecovery = async (client, user) => {
  const crypto = client.getCrypto()
  await crypto.bootstrapCrossSigning({
    authUploadDeviceSigningKeys: request => request({type: 'm.login.password', identifier: {type: 'm.id.user', user}, password: PASSWORD}),
  })
  const key = await crypto.createRecoveryKeyFromPassphrase()
  await crypto.bootstrapSecretStorage({createSecretStorageKey: async () => key, setupNewKeyBackup: true})
  return key.encodedPrivateKey
}

const secondOfSilence = () => {
  const wav = Buffer.alloc(44 + 8000)
  wav.write('RIFF')
  wav.writeUInt32LE(wav.length - 8, 4)
  wav.write('WAVEfmt ', 8)
  // Header size, then PCM and one channel, samples and bytes a second, bytes and bits a sample.
  new Uint8Array(wav.buffer, wav.byteOffset).set(new Uint8Array(new Uint32Array([16, 1 | 1 << 16, 4000, 8000, 2 | 16 << 16]).buffer), 16)
  wav.write('data', 36)
  wav.writeUInt32LE(8000, 40)
  return wav
}

const encryption = {type: 'm.room.encryption', state_key: '', content: {algorithm: 'm.megolm.v1.aes-sha2'}}

const scenario = async (name, homeserver) => {
  const step = text => console.log(`[${name}] ${text}`)
  const [alice, bob] = await Promise.all([device(homeserver, `alice-${name}`, {register: true}), device(homeserver, `bob-${name}`, {register: true})])
  const [recoveryKey] = await Promise.all([setUpRecovery(alice, `alice-${name}`), setUpRecovery(bob, `bob-${name}`)])
  const {room_id: roomId} = await alice.createRoom({name: 'Secret plans', invite: [bob.getUserId()], initial_state: [encryption]})
  await bob.joinRoom(roomId)
  // Long enough for three pages of history: 20 from the first sync, then 40 at a time.
  const {room_id: longRoom} = await alice.createRoom({name: 'Long read'})
  for (let sent = 0; sent < 90; sent += 10)
    await Promise.all(Array.from({length: 10}, (_, i) => plainText(alice, longRoom, `line ${sent + i}`)))
  await until('Bob to see Alice', () => bob.getRoom(roomId)?.getJoinedMemberCount() === 2)
  await bob.sendTextMessage(roomId, 'written before achat existed')
  await until('Alice’s first device to read it', () => alice.getRoom(roomId)?.getLiveTimeline().getEvents()
    .some(e => e.getContent().body === 'written before achat existed'))
  // Asked over HTTP because the SDK answers from a cache. It waits up to 10s before uploading.
  await until('the key backup', async () => {
    const response = await fetch(`${homeserver}/_matrix/client/v3/room_keys/version`, {headers: {Authorization: `Bearer ${alice.getAccessToken()}`}})
    return (await response.json()).count > 0
  }, 15_000)
  const gate = await startGate(homeserver)
  const {url: app, stop: stopApp} = await serveApp(gate.url)
  const browser = await playwright[name].launch()
  const problems = []
  const logged = []
  try {
    const context = await browser.newContext({viewport: {width: 390, height: 844}, hasTouch: true, isMobile: true})
    // Chromium alone, because the others offer no push here. No real push service is reachable from a test.
    if (name === 'chromium') {
      await context.addInitScript(() => {
        Object.defineProperty(Notification, 'permission', {get: () => 'granted'})
        Notification.requestPermission = async () => 'granted'
        const current = () => {
          const key = localStorage.getItem('test.push-key')
          return key && {
            toJSON: () => ({endpoint: 'https://push.example/device', keys: {p256dh: key, auth: 'auth-secret'}}),
            unsubscribe: async () => localStorage.removeItem('test.push-key'),
          }
        }
        PushManager.prototype.getSubscription = async () => current()
        PushManager.prototype.subscribe = async () => {
          const count = Number(localStorage.getItem('test.push-count')) + 1
          localStorage.setItem('test.push-count', count)
          localStorage.setItem('test.push-key', `key-${count}`)
          return current()
        }
      })
    }
    const page = await context.newPage()
    page.setDefaultTimeout(10_000)
    // WebKit reports a request cut off by going offline, which this test does on purpose, as a page error.
    page.on('pageerror', error => /access control checks/.test(error.message) || problems.push(`page error: ${error.message}`))
    // Taking a screenshot injects a style that WebKit reports as blocked.
    // The engine also looks up the server's name, which here is plain "localhost" and no server at all.
    if (!values.shots) page.on('console', message => /Content.Security.Policy|Refused to/i.test(message.text())
      && !message.text().includes('/localhost/.well-known/') && problems.push(message.text()))
    page.on('console', message => ['error', 'warning'].includes(message.type()) && logged.push(message.text().trim().slice(0, 300)))
    const shot = async label => values.shots && page.screenshot({path: join(values.shots, `${name}-${label}.png`)})

    await page.goto(app)
    // What the matrix-js-sdk version of achat left behind on this device.
    const old = await (await post(`${homeserver}/_matrix/client/v3/login`, null,
      {type: 'm.login.password', identifier: {type: 'm.id.user', user: `alice-${name}`}, password: PASSWORD})).json()
    await page.evaluate(async ({homeserverUrl, user_id: userId, device_id: deviceId, access_token: accessToken}) => {
      localStorage.setItem('achat.session', JSON.stringify({homeserverUrl, userId, deviceId, accessToken}))
      for (const name of [`matrix-js-sdk:achat-sync:${userId}:${deviceId}`, `achat-crypto:${userId}:${deviceId}::matrix-sdk-crypto`])
        await new Promise(resolve => (indexedDB.open(name).onsuccess = event => { event.target.result.close(); resolve() }))
    }, {...old, homeserverUrl: gate.url})
    const oldVersionLeft = () => page.evaluate(async () => [
      ...(localStorage.getItem('achat.session') ? ['session'] : []),
      ...(await indexedDB.databases()).map(d => d.name).filter(name => /achat-(sync|crypto):/.test(name)),
    ])
    await page.getByLabel('Server').fill(gate.url)
    await page.getByRole('button', {name: 'Continue'}).click()
    await page.getByLabel('Username').fill(`alice-${name}`)
    await page.getByLabel('Password').fill(PASSWORD)
    await shot('sign-in')
    await page.getByRole('button', {name: 'Sign in'}).click()

    await page.getByRole('link', {name: /Secret plans/}).waitFor()
    const ask = page.getByText('Get notified about new messages')
    if (await page.evaluate(() => 'PushManager' in window && 'Notification' in window)) {
      await ask.waitFor()
      await shot('ask')
      await page.getByRole('button', {name: 'Not now'}).click()
      await ask.waitFor({state: 'detached'})
      await page.getByText('Notifications are off.').waitFor()
      step('asks once about notifications')
    } else step('has no push, so the question is not tested here')

    await page.getByRole('link', {name: /Secret plans/}).click()
    await page.getByText('Can’t decrypt this yet').waitFor()
    step('a new device can’t read old messages')
    assert.equal((await oldVersionLeft()).length, 3, 'the old keys must stay until the backup can be read')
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
    await until('the old version’s data to go', async () => (await oldVersionLeft()).length === 0)
    const whoami = await fetch(`${homeserver}/_matrix/client/v3/account/whoami`, {headers: {Authorization: `Bearer ${old.access_token}`}})
    assert.equal(whoami.status, 401, 'the old session must end')
    step('then the old version’s login, messages and keys are gone')

    const restored = page.getByRole('listitem').filter({hasText: 'written before achat existed'})
    const sign = restored.getByRole('button', {name: /^Restored from backup/})
    const explanation = restored.locator('.trust', {hasText: 'Restored from backup'})
    await sign.waitFor()
    assert.equal(await explanation.count(), 0, 'the reason stays out of the way')
    await sign.click()
    await explanation.waitFor()
    await shot('sign')
    await sign.click()
    await explanation.waitFor({state: 'detached'})
    await shot('sign-closed')
    step('a restored message carries a small sign that explains itself')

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

    const send = page.getByRole('button', {name: 'Send'})
    const box = page.getByLabel('Message', {exact: true})
    const menuOf = async text => {
      // A long press, as a phone sends it.
      const bubble = page.locator('.message', {hasText: text}).locator('.bubble')
      await bubble.dispatchEvent('pointerdown', {pointerType: 'touch', clientX: 5, clientY: 5})
      await page.getByRole('dialog').waitFor()
      await bubble.dispatchEvent('pointerup', {pointerType: 'touch'})
      return page.getByRole('dialog')
    }
    await box.fill('a draft')
    await (await menuOf('hello from achat')).getByRole('button', {name: 'Edit'}).click()
    assert.equal(await box.inputValue(), 'hello from achat')
    await shot('editing')
    await box.fill('hello again from achat')
    await send.click()
    await page.getByRole('listitem').getByText('hello again from achat').waitFor()
    assert.equal(await box.inputValue(), 'a draft', 'the draft must come back')
    await until('Bob to see the edit', () => bob.getRoom(roomId).findEventById(received.getId())?.getContent().body === 'hello again from achat')
    await box.fill('sent by mistake')
    await send.click()
    await until('the mistake to arrive', () => page.locator('.message[data-status=sent]', {hasText: 'sent by mistake'}).count())
    const menu = await menuOf('sent by mistake')
    await shot('menu')
    page.once('dialog', dialog => dialog.accept())
    await menu.getByRole('button', {name: 'Delete for everyone'}).click()
    await page.getByRole('listitem').getByText('sent by mistake').waitFor({state: 'detached'})
    assert.equal(await (await menuOf('fixed typo')).getByRole('button', {name: 'Edit'}).count(), 0, 'only your own messages can be edited')
    await page.keyboard.press('Escape')
    step('your own messages can be edited and deleted from a long press')

    gate.sendsToRefuse = 2
    await box.fill('sent while the server says to slow down')
    await send.click()
    await page.getByText('Not sent yet. Trying again…').waitFor()
    await until('a message to get through a busy server', () => bob.getRoom(roomId).getLiveTimeline().getEvents()
      .some(e => e.getContent().body === 'sent while the server says to slow down'))
    assert.equal(gate.sendsToRefuse, 0)
    step('a message keeps trying while the server asks to slow down')

    await page.getByRole('link', {name: 'People'}).click()
    await page.getByRole('region', {name: 'People'}).getByText(bob.getUserId()).waitFor()
    await shot('people')
    await page.goBack()
    await box.waitFor()
    assert.equal(await page.getByRole('region', {name: 'People'}).count(), 0)
    step('a panel opens over the room, and the back button closes it')

    assert.equal((await plainText(bob, roomId, 'psst, in the clear')).status, 200)
    const clear = page.getByRole('listitem').filter({hasText: 'psst, in the clear'})
    await clear.getByText('Not encrypted').waitFor()
    assert.equal(await page.getByRole('listitem').getByText('Not encrypted').count(), 1, 'encrypted messages must not be flagged')
    step('a message the server could have forged is flagged')

    await page.getByLabel('Attach a file').setInputFiles('public/icon-192.png')
    const image = page.getByRole('img', {name: 'icon-192.png'})
    await image.waitFor()
    await until('the image to draw', () => image.evaluate(element => element.naturalWidth === 192))
    const sent = await until('Bob to get the file', () => bob.getRoom(roomId).getLiveTimeline().getEvents()
      .find(e => e.getContent().msgtype === 'm.image'))
    assert.ok(sent.getContent().file?.key && !sent.getContent().url, 'the file must be encrypted')
    step('files are sent encrypted, and decrypt')

    await page.getByLabel('Attach a file').setInputFiles({name: 'note.wav', mimeType: 'audio/wav', buffer: secondOfSilence()})
    const player = page.locator('audio')
    await until('the recording to load', () => player.evaluate(element => element.readyState > 0))
    const faster = page.getByRole('button', {name: 'Faster'})
    await faster.click()
    assert.equal(await player.evaluate(element => element.playbackRate), 1.25)
    while (await faster.isEnabled()) await faster.click()
    assert.equal(await player.evaluate(element => element.playbackRate), 3)
    await page.getByRole('button', {name: 'Slower'}).click()
    assert.equal(await player.evaluate(element => element.playbackRate), 2.75)
    step('a recording plays at 1× to 3×, in steps of a quarter')
    await shot('room')

    await page.reload()
    await page.getByRole('listitem').getByText('hello again from achat').waitFor()
    await page.evaluate(() => navigator.serviceWorker.ready)
    assert.equal(await ask.count(), 0, '“Not now” must last')
    step('a reload keeps the session and keys')

    if (name === 'chromium') {
      const pushers = async () => (await (await fetch(`${homeserver}/_matrix/client/v3/pushers`, {headers: {Authorization: `Bearer ${gate.token}`}})).json()).pushers
        .map(({kind, app_id, pushkey, data}) => ({kind, app_id, pushkey, data}))
      // worker/matrixPush.ts reads `endpoint` and `auth`. The engine adds the rest; docs/architecture.md says who learns it.
      const userId = alice.getUserId()
      const expected = [{kind: 'http', app_id: 'dev.achat.web', pushkey: 'key-1',
        data: {url: `${app.replace('http:', 'https:')}/_matrix/push/v1/notify`, format: 'event_id_only', endpoint: 'https://push.example/device', auth: 'auth-secret',
          p256dh: 'key-1', user_id: userId, default_payload: {user_id: userId}}}]
      await page.getByRole('link', {name: 'Back to rooms'}).click()
      await page.getByRole('button', {name: 'Turn on'}).first().click()
      await page.getByText('Notifications are on.').waitFor()
      assert.deepEqual(await pushers(), expected)
      gate.pushersSet = 0
      await page.reload()
      await until('it to register again', () => gate.pushersSet > 0)
      assert.deepEqual(await pushers(), expected, 'a subscription that still works must be kept')
      await page.getByRole('button', {name: 'Turn off'}).first().click()
      await page.getByText('Notifications are off.').waitFor()
      assert.deepEqual(await pushers(), [])
      step('notifications are registered with the server, kept, and turned off')
      await page.getByRole('link', {name: /Secret plans/}).click()
    }

    // A page of history with nothing to show must not stop the loading: rename the room 60 times.
    for (let i = 1; i <= 60; i++) await alice.setRoomName(roomId, i === 60 ? 'Secret plans' : `Name ${i}`)
    // Then miss more messages than one sync returns.
    await page.getByRole('link', {name: 'Back to rooms'}).click()
    await context.setOffline(true)
    for (let i = 1; i <= 45; i++) await bob.sendTextMessage(roomId, `missed ${i}.`)
    await context.setOffline(false)
    await page.getByRole('link', {name: /Secret plans.*missed 45\./s}).click()
    const timeline = page.locator('.timeline')
    await timeline.getByText('missed 45.', {exact: true}).waitFor()
    await until('the whole history', async () => {
      await timeline.evaluate(element => { element.scrollTop = 0 })
      return page.getByText('Start of the conversation').isVisible()
    })
    const wanted = ['written before achat existed', ...Array.from({length: 45}, (_, i) => `missed ${i + 1}.`)]
    let missing
    await until('every message', async () => {
      const seen = await page.locator('.message .text').allInnerTexts()
      missing = wanted.filter(text => !seen.includes(text))
      return missing.length === 0
    }, 3000).catch(() => assert.deepEqual(missing, [], 'no message may vanish after a gap'))
    // The same again without leaving the room, which had already reached its start.
    await context.setOffline(true)
    for (let i = 46; i <= 80; i++) await bob.sendTextMessage(roomId, `missed ${i}.`)
    await context.setOffline(false)
    await timeline.getByText('missed 80.', {exact: true}).waitFor()
    await until('the second gap to fill', async () => {
      await timeline.evaluate(element => { element.scrollTop = 0 })
      return (await timeline.getByText('missed 46.', {exact: true}).count()) === 1
    })
    step('nothing is lost after being offline, and all history loads')

    const reading = timeline.getByText('missed 20.', {exact: true})
    await reading.evaluate(element => element.scrollIntoView({block: 'center'}))
    await page.waitForFunction(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => done(true)))))
    const before = (await reading.boundingBox()).y
    await bob.sendTextMessage(roomId, 'arrives while reading')
    await timeline.getByText('arrives while reading').waitFor({state: 'attached'})
    assert.ok(Math.abs((await reading.boundingBox()).y - before) < 2, 'text being read must not move')
    step('a new message doesn’t move what you’re reading')

    const second = await context.newPage()
    second.setDefaultTimeout(10_000)
    await second.goto(app)
    await second.getByRole('button', {name: 'Use it here'}).click()
    await second.getByRole('link', {name: /Secret plans/}).waitFor()
    await page.getByText('achat moved to another tab').waitFor()
    await second.close()
    await page.getByRole('button', {name: 'Check again'}).click()
    await page.getByRole('listitem').getByText('arrives while reading').waitFor()
    step('only one tab runs at a time')

    // Hold back a page of history, so there's a moment to measure before it lands above.
    const letThrough = gate.holdSecondPage()
    await page.getByRole('link', {name: 'Back to rooms'}).click()
    await page.getByRole('link', {name: /Long read/}).click()
    await until('a second page to be asked for', async () => {
      await timeline.evaluate(element => { element.scrollTop = 0 })
      return gate.pagesAsked > 1
    })
    const settled = () => page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))))
    await settled()
    const top = await page.locator('.message').first().elementHandle()
    const count = await page.locator('.message').count()
    assert.ok(await timeline.evaluate(e => e.scrollHeight - e.clientHeight - e.scrollTop > 100), 'must be scrolled up for this to mean anything')
    const topBefore = (await top.boundingBox()).y
    letThrough()
    await until('older messages above', async () => (await page.locator('.message').count()) > count)
    await settled()
    assert.ok(Math.abs((await top.boundingBox()).y - topBefore) < 2, 'older messages must not push the text away')
    step('older messages load without moving what you’re reading')
    await page.getByRole('link', {name: 'Back to rooms'}).click()
    await page.getByRole('link', {name: /Secret plans/}).click()

    if (name === 'chromium') {
      await page.reload() // now controlled by the service worker, so the shell gets cached
      await page.getByRole('listitem').getByText('arrives while reading').waitFor()
      await context.setOffline(true)
      await page.reload()
      await page.getByText('Loading your rooms').or(page.getByRole('listitem').getByText('arrives while reading')).first().waitFor()
      await context.setOffline(false)
      step('the app opens offline')
      await page.getByRole('link', {name: 'Back to rooms'}).waitFor()
    }

    await page.getByRole('link', {name: 'Back to rooms'}).click()
    await page.evaluate(async () => (await caches.open('achat-room-names-v1')).put('/room-names', new Response('{}')))
    page.once('dialog', dialog => dialog.accept())
    await page.getByRole('button', {name: 'Sign out'}).click()
    await page.getByLabel('Server').waitFor()
    const databases = () => page.evaluate(async () => (await indexedDB.databases()).map(d => d.name))
    // The sign-in screen has a new engine ready, with an empty place for the next session.
    assert.deepEqual(await databases(), ['achat-session'])
    assert.equal(await page.evaluate(() => new Promise(resolve => {
      indexedDB.open('achat-session').onsuccess = ({target: {result: db}}) => {
        db.transaction('session').objectStore('session').count().onsuccess = event => { db.close(); resolve(event.target.result) }
      }
    })), 0)
    assert.equal(await page.evaluate(() => caches.has('achat-room-names-v1')), false)
    step('signing out leaves no keys or messages behind')

    const signIn = async () => {
      await page.getByLabel('Server').fill(gate.url)
      await page.getByRole('button', {name: 'Continue'}).click()
      await page.getByLabel('Username').fill(`alice-${name}`)
      await page.getByLabel('Password').fill(PASSWORD)
      await page.getByRole('button', {name: 'Sign in'}).click()
      await page.getByRole('link', {name: /Secret plans/}).waitFor()
    }
    await signIn()
    assert.equal((await post(`${homeserver}/_matrix/client/v3/logout`, gate.token)).status, 200)
    await page.getByText('this device was signed out').waitFor()
    assert.notDeepEqual(await databases(), [], 'nothing may be erased without asking')
    await page.getByRole('button', {name: 'Erase messages'}).click()
    await signIn()
    step('a forced sign-out asks before erasing, then lets you back in')
    assert.deepEqual(problems, [])
  } catch (error) {
    const page = browser.contexts()[0]?.pages()[0]
    if (page) console.error(`[${name}] page said:\n${await page.locator('body').innerText().catch(() => '')}\n${[...problems, ...logged.slice(-20)].join('\n')}`)
    if (page && values.shots) await page.screenshot({path: join(values.shots, `${name}-failure.png`)})
    throw error
  } finally {
    bob.stopClient()
    alice.stopClient()
    await browser.close()
    stopApp()
    gate.stop()
  }
}

const homeserver = await startHomeserver()
setTimeout(() => {
  console.log('browser-test: FAIL (took over 90s)')
  homeserver.stop()
  process.exit(1)
}, 90_000).unref()
const results = await Promise.allSettled(browsers.map(name => scenario(name, homeserver.url)))
homeserver.stop()
results.forEach((result, i) => result.status === 'rejected' && console.error(`[${browsers[i]}] FAILED`, result.reason))
const failed = results.some(result => result.status === 'rejected')
console.log(failed ? 'browser-test: FAIL' : 'browser-test: PASS')
process.exit(failed ? 1 : 0)

// For the scenarios about keys that achat gets while it's closed (public/sw/fetchKey.js, public/sw/login.js): signs in as on matrix.org, asks
// the real service worker without a push, which only Chromium lets a test make, and takes guards away to see the tests fail.
import {readFileSync} from 'node:fs'
import {PASSWORD, post, until, untilHeard, untilKey} from './fixture.mjs'
import {CLIENT, startAuthServer} from './authServer.mjs'

const script = text => response => response.writeHead(200, {'content-type': 'text/javascript', 'cache-control': 'no-cache'}).end(text)

/** `BREAK=name,name node scripts/browser-test.mjs …` takes these away. The last three about the login partly cover for each other. */
const BREAKS = {
  look: ['login', 'if (await isEngineThere()) return OPEN\n      const login', 'const login'],
  lock: ['login', "'achat-login'", "'achat-other'"], // as an achat from before, which doesn't wait for a renewal
  compare: ['login', 'if (tokens?.refresh_token !== refresh) return', ''],
  before: ['login', '= await renew(signal, login)\n    if (await isEngineThere()) return OPEN', '= await renew(signal, login)'],
  after: ['login', '{access_token, refresh_token})) return NOT\n    if (await isEngineThere()) return OPEN', '{access_token, refresh_token})) return NOT'],
  old: ['login', '    if (![login.before?.of, login.before?.refresh_token].includes(refresh_token)) return OLD\n', ''], // scripts/login-orders.fuzz.test.mjs
  back: ['login', 'else if (isOver)', 'else if (false)'], // the next one covers for it
  beside: ['login', 'if (before) store.put({of: after.refresh_token, ...before}, BEFORE)', 'if (false) return'],
  store: ['fetchKey', 'const name = `${store}::matrix-sdk-crypto`', "const {name} = (await indexedDB.databases()).filter(one => one.name.endsWith('::matrix-sdk-crypto')).sort((a, b) => a.name < b.name ? -1 : 1)[0]"],
  sender: ['fetchKey', 'if (!await isTheirs(keysIn, sender, userId, told, device)) return', 'if (false) return'],
  signed: ['fetchKey', 'if (!await isSignedBy(identity.self_signing_key, device)) return false', ''],
  close: ['fetchKey', '    const response = await fetch(`${homeserver}', '    const held = await answer(indexedDB.open((await indexedDB.databases()).find(({name}) => name.endsWith("::matrix-sdk-crypto")).name))\n    setTimeout(() => held.close(), 4000)\n    const response = await fetch(`${homeserver}'], // open while the server is asked
}
/** `without` names guards, and `changes` has more of the same. */
export const serveWorker = (answers, {without = [], changes = []} = {}) => {
  const all = [...[...without, ...(process.env.BREAK?.split(',') ?? [])].map(name => BREAKS[name]), ...changes]
  for (const name of ['login', 'fetchKey']) {
    answers.set(`/sw/${name}.js`, script(all.filter(([where]) => where === name).reduce((code, [, what, instead]) => {
      if (!code.includes(what)) throw new Error(`That isn’t there: ${what}`)
      return code.replace(what, () => instead)
    }, readFileSync(`public/sw/${name}.js`, 'utf8'))))
  }
  answers.set('/sw.js', script(`${readFileSync('public/sw.js', 'utf8')}
self.addEventListener('message', event => {
  if (!event.data?.readWithKey) return
  const {roomId, sender, content, besideEngine = false} = event.data.readWithKey
  event.waitUntil(self.fetchKey({roomId, sessionId: content.session_id, sender, besideEngine}).then(async ({session, ...how}) => ({...how, text: session && (await self.openMessage(session, {roomId, ciphertext: content.ciphertext}))?.content.body})).then(read => event.ports[0].postMessage(read)))
})
`))
}

export const signInWithTokens = async ({page, app, gate, homeserver, me, bob, alice, unlock}) => {
  const login = await (await post(`${homeserver}/_matrix/client/v3/login`, null, {type: 'm.login.password', identifier: {type: 'm.id.user', user: me}, password: PASSWORD})).json()
  const server = startAuthServer({gate, token: login.access_token})
  await page.goto(app)
  await page.evaluate(async () => { await navigator.serviceWorker.ready }) // WebKit on Linux can leave it half installed if its page goes away
  await page.evaluate(({gateUrl, clientId}) => localStorage.setItem('achat.oauth-pending', JSON.stringify({
    state: 'mine', homeserver: gateUrl, tokenEndpoint: `${gateUrl}/oauth2/token`, clientId, deviceId: 'unused', verifier: 'verifier',
  })), {gateUrl: gate.url, clientId: CLIENT})
  await page.goto('about:blank')
  await page.goto(`${app}/#state=mine&code=one-time`)
  await page.getByRole('link', {name: /Secret plans/}).waitFor()
  const aliceId = alice.getUserId()
  await untilHeard(bob, 'Bob’s app to hear of this device', async () => (await bob.getCrypto().getUserDeviceInfo([aliceId])).get(aliceId)?.has(login.device_id))
  await unlock()
  // The service worker renews the login only once this achat has done so itself.
  server.expireAll()
  await page.reload()
  await until('achat to have renewed its login, and saved that', () => page.evaluate(async () => {
    const answer = request => new Promise(resolve => { request.onsuccess = () => resolve(request.result) })
    const database = await answer(indexedDB.open('achat-session'))
    const before = await answer(database.transaction('session').objectStore('session').get('before'))
    database.close()
    return !!before
  }))
  server.renewals = 0
  return server
}

/** What the service worker makes of a message whose key isn't here, asked from a page of this address without achat in it: `text`, or `why` not. */
export const readClosed = (beside, message, limitMs = 40_000) => beside.evaluate(async ({given, limitMs}) => {
  const {active} = await navigator.serviceWorker.ready
  const {port1, port2} = new MessageChannel()
  const answer = new Promise(resolve => { port1.onmessage = ({data}) => resolve(data) })
  active.postMessage({readWithKey: given}, [port2])
  return Promise.race([answer, new Promise(resolve => setTimeout(resolve, limitMs, {why: 'no answer'}))])
}, {given: message, limitMs})

/** Bob writes with a new key, and it arrives as the homeserver has it. */
export const sayer = ({homeserver, alice, bob, roomId}) => async (body, {isNew = true} = {}) => {
  if (isNew) await bob.getCrypto().forceDiscardSession(roomId)
  const {event_id: eventId} = await bob.sendTextMessage(roomId, body)
  const {sender, content} = await (await fetch(`${homeserver}/_matrix/client/v3/rooms/${encodeURIComponent(roomId)}/event/${encodeURIComponent(eventId)}`, {headers: {Authorization: `Bearer ${alice.getAccessToken()}`}})).json()
  return {roomId, eventId, sender, content}
}

/** Until the engine is sure of Bob's device. Now and then it isn't for one key, whatever comes later, so he says hello again. */
export const getToKnow = async (beside, say) => {
  for (let tries = 1; ; tries++) {
    try {
      return await untilKnown(beside, 'the engine to know whose device it is', await say(`hello ${tries}`))
    } catch (error) {
      if (tries === 3) throw error
    }
  }
}

/** In the page: everything in the engine's key store, as text. */
export const keyStore = async () => {
  const {name} = (await indexedDB.databases()).find(({name}) => name.endsWith('::matrix-sdk-crypto'))
  const answer = request => new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
  const database = await answer(indexedDB.open(name))
  const stores = [...database.objectStoreNames]
  const transaction = database.transaction(stores)
  const contents = await Promise.all(stores.map(async store => [store, await answer(transaction.objectStore(store).getAllKeys()), await answer(transaction.objectStore(store).getAll())]))
  database.close()
  return JSON.stringify([database.version, contents])
}
/** Until the engine has the key, and has found out whose device it came from. That can take it a moment longer. */
export const untilKnown = async (beside, what, message, how) => {
  await beside.evaluate(() => new Promise((resolve, reject) => {
    if (self.decryptMessage) return resolve()
    document.head.append(Object.assign(document.createElement('script'), {src: '/sw/decrypt.js', onload: resolve, onerror: reject}))
  }))
  return untilKey(beside, what, message, how)
}

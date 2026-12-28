// For the trial of issue #24: serves achat's service worker with trial/ added to it, signs in as on matrix.org, and asks the worker.
import {readFileSync} from 'node:fs'
import {PASSWORD, post, untilHeard} from './fixture.mjs'
import {startAuthServer} from './authServer.mjs'

const script = text => response => response.writeHead(200, {'content-type': 'text/javascript', 'cache-control': 'no-cache'}).end(text)

/** To see the tests fail: `BREAK=name` takes one guard away. */
const BREAKS = {
  lock: [['login', "'achat-login'", "'achat-other'"]], // so that achat doesn't wait for a renewal
  compare: [['login', 'if (tokens?.refresh_token !== before) return', '']],
  look: [['login', 'if (await isEngineThere()) return OPEN\n    const login', 'const login']],
  before: [['login', 'if (await isEngineThere()) return OPEN\n    if (!await replace', 'if (!await replace']], // the next two cover for it, and it for them
  after: [['login', "if (await isEngineThere()) return {...OPEN, why: 'achat has opened'}", '']],
  later: [['login', "if (!await replace(login.tokens.refresh_token, fresh)) return {why: 'changed meanwhile'}", 'setTimeout(() => replace(login.tokens.refresh_token, fresh), 200)']], // used before it's saved
  store: [['peek', "const name = `${store}::matrix-sdk-crypto`", "const {name} = (await indexedDB.databases()).filter(one => one.name.endsWith('::matrix-sdk-crypto')).sort((a, b) => a.name < b.name ? -1 : 1)[0]"]],
  sender: [['peek', 'from !== sender || ', ''], ['peek', 'if (!await isTheirs(keysIn, sender, told, device)) return', 'if (false) return']],
  identity: [['peek', 'if (!signature || !await crypto', 'if (false && !await crypto']],
  close: [['peek', 'database.onversionchange = () => database.close()', ''], ['peek', '    const response = await fetch(', '    await indexedDB.databases()\n    const held = await answer(indexedDB.open(`${store}::matrix-sdk-crypto`)) // open while it waits\n    setTimeout(() => held.close(), 12_000)\n    const response = await fetch(']],
}
const read = (name, broken) => broken.flatMap(guard => BREAKS[guard]).filter(([where]) => where === name).reduce((code, [, what, instead]) => {
  if (!code.includes(what)) throw new Error(`That guard isn’t there: ${what}`)
  return code.replace(what, () => instead)
}, readFileSync(`trial/${name}.js`, 'utf8'))

export const addTrial = (answers, {more = [], without = []} = {}) => {
  const broken = [...without, ...(process.env.BREAK?.split(',') ?? [])]
  const names = ['peek', 'login', 'worker', ...more]
  if (names.includes('engine')) {
    const glue = readFileSync('src/engine/generated/sable_wasm.js', 'utf8').replace(/^export \{.*\};?$/m, '').replace(/^export /gm, '').replaceAll('import.meta.url', 'self.location.href')
    answers.set('/trial/glue.js', script(`self.engineGlue = (() => {\n${glue}\nreturn {init: __wbg_init, SableCore}\n})()\n`))
    names.splice(names.indexOf('engine'), 0, 'glue')
  }
  names.filter(name => name !== 'glue').forEach(name => answers.set(`/trial/${name}.js`, script(read(name, broken))))
  answers.set('/sw/decrypt.js', script(readFileSync('public/sw/decrypt.js', 'utf8').replace('  /** Undefined if its key isn', '  self.openMegolm = (session, ciphertext) => open(session, bytes(ciphertext))\n  /** Undefined if its key isn')))
  answers.set('/sw.js', script(`${readFileSync('public/sw.js', 'utf8')}\nimportScripts(${names.map(name => `'/trial/${name}.js'`).join(', ')})\n`))
}

export const signInWithTokens = async ({page, app, gate, homeserver, me, bob, alice, unlock}) => {
  const login = await (await post(`${homeserver}/_matrix/client/v3/login`, null, {type: 'm.login.password', identifier: {type: 'm.id.user', user: me}, password: PASSWORD})).json()
  const server = startAuthServer({gate, token: login.access_token})
  await page.goto(app)
  await page.evaluate(gateUrl => localStorage.setItem('achat.oauth-pending', JSON.stringify({
    state: 'mine', homeserver: gateUrl, tokenEndpoint: `${gateUrl}/oauth2/token`, clientId: 'client', deviceId: 'unused', verifier: 'verifier',
  })), gate.url)
  await page.goto('about:blank')
  await page.goto(`${app}/#state=mine&code=one-time`)
  await page.getByRole('link', {name: /Secret plans/}).waitFor()
  const aliceId = alice.getUserId()
  await untilHeard(bob, 'Bob’s app to hear of this device', async () => (await bob.getCrypto().getUserDeviceInfo([aliceId])).get(aliceId)?.has(login.device_id))
  await unlock()
  return server
}

/** Asks the real service worker, from a page of this address without achat in it. */
export const askWorker = (beside, trial, kind = 'trial') => beside.evaluate(async ({given, kind}) => {
  const {active} = await navigator.serviceWorker.ready
  const {port1, port2} = new MessageChannel()
  const answer = new Promise(resolve => { port1.onmessage = ({data}) => resolve(data) })
  active.postMessage({[kind]: given}, [port2])
  return Promise.race([answer, new Promise(resolve => setTimeout(resolve, 70_000, {why: 'no answer'}))])
}, {given: trial, kind})

// Getting a key while achat is closed (public/sw/fetchKey.js): whose keys it goes by, whose text it gives, and that signing out can
// delete the keys meanwhile.
import assert from 'node:assert/strict'
import {hold, PASSWORD, post, until} from './fixture.mjs'
import {getToKnow, readClosed, sayer, serveWorker, signInWithTokens, untilKnown} from './keyWorker.mjs'

/** In the page: another login's key store beside achat's, with a position that's `by` later. */
const leaveAnother = async by => {
  const answer = request => new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
  const {name, version} = (await indexedDB.databases()).find(one => one.name.endsWith('::matrix-sdk-crypto'))
  const real = await answer(indexedDB.open(name))
  const all = new Map()
  for (const store of real.objectStoreNames) all.set(store, [await answer(real.transaction(store).objectStore(store).getAllKeys()), await answer(real.transaction(store).objectStore(store).getAll())])
  real.close()
  const opening = indexedDB.open('achat-account-a0::matrix-sdk-crypto', version)
  opening.onupgradeneeded = () => all.forEach(([keys, values], store) => {
    const copy = opening.result.createObjectStore(store)
    keys.forEach((key, i) => copy.put(key === 'next_batch_token' ? btoa(JSON.stringify(String(Number(JSON.parse(atob(values[i]))) + by))).replaceAll('=', '') : values[i], key))
  })
  ;(await answer(opening)).close()
}
/** In the page: changes who has signed Bob's device, and gives what was there before. */
const swapIdentity = async ({user, before}) => {
  const answer = request => new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
  const database = await answer(indexedDB.open((await indexedDB.databases()).find(one => one.name === 'achat-account-a1::matrix-sdk-crypto').name))
  const store = database.transaction('identities', 'readwrite').objectStore('identities')
  const now = await answer(store.get(user))
  const all = JSON.parse(atob(now))
  const mine = JSON.parse(atob(await answer(store.get((await answer(store.getAllKeys())).find(key => key !== user)))))
  // Alice's key under the name of his: the signature is there, but isn't by that key.
  const [name] = Object.keys(all.Other.self_signing_key.keys)
  all.Other.self_signing_key.keys = {[name]: Object.values(mine.Own.self_signing_key.keys)[0]}
  await answer(store.put(before ?? btoa(JSON.stringify(all)).replaceAll('=', ''), user))
  database.close()
  return now
}

export const run = async world => {
  const {page, context, app, homeserver, me, alice, bob, roomId, answers, step} = world
  // It asks the server each time, also for a key that it has just had.
  serveWorker(answers, {changes: [['fetchKey', 'return last ? findKey(', 'return false ? findKey(']]})
  const auth = await signInWithTokens(world)
  const say = sayer(world)
  const beside = await context.newPage()
  await beside.goto(`${app}/icon-192.png`)
  const read = push => readClosed(beside, push)
  await getToKnow(beside, say)

  // Bob stands in for the bot of a bridge, and Fay is somebody whom it brings: an account that has no keys.
  const fay = await (await post(`${homeserver}/_matrix/client/v3/register`, null, {username: `fay-of-${me}`, password: PASSWORD, auth: {type: 'm.login.dummy'}})).json()
  await bob.invite(roomId, fay.user_id)
  assert.ok((await post(`${homeserver}/_matrix/client/v3/join/${encodeURIComponent(roomId)}`, fay.access_token, {})).ok)
  const {master_keys: masters} = await (await post(`${homeserver}/_matrix/client/v3/keys/query`, fay.access_token, {device_keys: {[bob.getUserId()]: []}})).json()
  const [key] = Object.values(masters[bob.getUserId()].keys)
  const bridge = {bot: bob.getUserId(), key, isOfTwo: true}
  assert.ok(bridge.key)
  /** What Bob has encrypted, as if Fay had written it. */
  const fromFay = message => ({...message, sender: fay.user_id, person: fay.user_id, bridge})
  const here = await say('brought from elsewhere')
  await untilKnown(beside, 'the engine to know that Fay has no keys', fromFay(here))
  const readHere = push => beside.evaluate(async given => {
    const said = []
    const read = await self.decryptMessage(given, (...why) => said.push(why))
    return read?.content.body ?? said[0]
  }, push)
  assert.equal(await readHere(fromFay(here)), 'brought from elsewhere')
  assert.deepEqual(await readHere({...fromFay(here), bridge: undefined}), ['not sure', undefined, 'same server'])
  assert.deepEqual(await readHere({...fromFay(here), bridge: {...bridge, key: 'another'}}), ['not sure', undefined, 'bridge changed'])
  assert.deepEqual(await readHere({...fromFay(here), sender: alice.getUserId(), person: alice.getUserId()}), ['not sure', undefined, 'has own keys'])
  step('with the engine’s real keys: what one’s own bridge brings can be read, and only that')
  await page.goto('about:blank')

  const one = await say('one')
  await say('two')
  const said = await read({...one, sender: alice.getUserId()})
  assert.equal(said.text, undefined, 'Bob’s message as if Alice had written it')
  assert.equal((await read(one)).text, 'one')
  step(`with another sender: ${said.why}`)
  assert.equal((await read(fromFay(one))).text, 'one')
  assert.equal((await read({...fromFay(one), bridge: undefined})).why, 'not there')
  assert.equal((await read({...fromFay(one), bridge: {...bridge, key: 'another'}})).why, 'not sure')
  step('and the key that a bridge’s bot has sent is fetched while achat is closed')

  const real = await beside.evaluate(swapIdentity, {user: bob.getUserId()})
  assert.equal((await read(one)).why, 'not sure')
  await beside.evaluate(swapIdentity, {user: bob.getUserId(), before: real})
  assert.equal((await read(one)).text, 'one')
  step('no text from a device that its owner’s identity hasn’t signed')

  // Not known here where exactly the server's newest is, and a position after that deletes nothing.
  for (let by = 1; by <= 8; by++) {
    await beside.evaluate(leaveAnother, by)
    await read(one)
    await beside.evaluate(() => new Promise(resolve => { indexedDB.deleteDatabase('achat-account-a0::matrix-sdk-crypto').onsuccess = resolve }))
  }
  assert.equal((await read(one)).text, 'one', 'the server still has the key')
  step('another login’s keys on the device: the server keeps what achat hasn’t had yet')

  const [goOn, before] = [hold(auth, 'askedHeld'), auth.asked]
  const reading = read(one)
  await until('the server to be asked', () => auth.asked > before)
  const took = await beside.evaluate(() => {
    const started = performance.now()
    return new Promise(resolve => { indexedDB.deleteDatabase('achat-account-a1::matrix-sdk-crypto').onsuccess = () => resolve(performance.now() - started) })
  })
  goOn()
  assert.ok(took < 3000, `deleting the keys had to wait for ${took} ms`)
  assert.equal((await reading).text, undefined)
  assert.equal(await beside.evaluate(async () => (await indexedDB.databases()).some(({name}) => name.endsWith('::matrix-sdk-crypto'))), false)
  step('the keys can be deleted while the server is being asked, and don’t come back')
}

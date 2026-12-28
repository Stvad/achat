// The trial of issue #24: the service worker reads a message whose key came while achat was closed, and changes nothing in the key store.
import assert from 'node:assert/strict'
import {inConversation, until, untilAllSent} from './fixture.mjs'
import {addTrial, askWorker, signInWithTokens} from './trialWorker.mjs'

/** Everything in the engine's key store, as text. */
const keyStore = async () => {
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

export const run = async world => {
  const {page, context, app, homeserver, alice, bob, roomId, answers, step} = world
  addTrial(answers)
  const auth = await signInWithTokens(world)
  const said = async (body, renewed = true) => {
    if (renewed) await bob.getCrypto().forceDiscardSession(roomId)
    const {event_id: eventId} = await bob.sendTextMessage(roomId, body)
    const {sender, content} = await (await fetch(`${homeserver}/_matrix/client/v3/rooms/${encodeURIComponent(roomId)}/event/${encodeURIComponent(eventId)}`, {headers: {Authorization: `Bearer ${alice.getAccessToken()}`}})).json()
    return {roomId, sender, content}
  }
  const first = await said('the first')
  await page.getByRole('link', {name: /Secret plans.*the first/s}).click()
  const beside = await context.newPage()
  await beside.goto(`${app}/icon-192.png`)
  const read = push => askWorker(beside, push)
  // Who made a key can take the engine a moment longer than the key itself.
  await until('the engine to know whose device it is', async () => (await read(first)).text === 'the first')

  await page.goto('about:blank')
  let before = await beside.evaluate(keyStore)
  const one = await said('one, with a new key')
  let answer = await read(one)
  step(JSON.stringify(answer))
  assert.equal(answer.text, 'one, with a new key')
  assert.equal((await read(await said('two, with the same', false))).text, 'two, with the same')
  assert.equal((await read(await said('three, with another'))).text, 'three, with another')
  assert.equal(await beside.evaluate(keyStore), before)
  step('messages with new keys are read, and nothing in the key store has changed')

  auth.expireAll()
  answer = await read(await said('four'))
  step(JSON.stringify(answer))
  assert.equal(answer.text, 'four')
  assert.equal(auth.renewals, 1)
  assert.equal(await beside.evaluate(keyStore), before)
  step('also once the login has run out')

  await page.goto(app)
  await page.getByRole('link', {name: /Secret plans.*four/s}).click()
  for (const text of ['one, with a new key', 'two, with the same', 'three, with another', 'four']) await inConversation(page, text).waitFor()
  // An answer, so that Bob's app begins a new chain with its next key.
  await page.getByRole('textbox', {name: 'Message', exact: true}).fill('an answer')
  await page.getByRole('button', {name: 'Send', exact: true}).click()
  await inConversation(page, 'an answer').waitFor()
  await untilAllSent(page)
  await until('Bob to have it', () => bob.getRoom(roomId).getLiveTimeline().getEvents().some(event => event.getContent().body === 'an answer'))
  await page.goto('about:blank')
  before = await beside.evaluate(keyStore)
  assert.equal((await read(await said('five, in a new chain'))).text, 'five, in a new chain')
  assert.equal(await beside.evaluate(keyStore), before)
  step('achat then gets all keys itself, and it works after an answer, too')

  assert.notEqual((await read({...one, sender: alice.getUserId()})).text, 'one, with a new key')
  const both = await Promise.all([auth.expireAll(), read(await said('six')), read(await said('seven'))])
  assert.deepEqual(both.slice(1).map(({text}) => text), ['six', 'seven'])
  assert.equal(auth.refusals, 0)
  step('and with two at once')
}

// What a notification can say about an encrypted message: the reader in public/sw/decrypt.js against
// the engine's real key store. What the notification then looks like is for scripts/message-notification.test.mjs.
import assert from 'node:assert/strict'
import {leaveAchat, openSettings, signOut, until} from './fixture.mjs'

export const everyFewHours = 'what may be shown, and that signing out deletes the keys meanwhile, has fast tests (sw-decrypt.fuzz.test.mjs)'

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

export const run = async ({page, context, browserName, app, homeserver, alice, bob, roomId, gate, signIn, unlock, step, shot}) => {
  /** As the homeserver would push it. */
  const pushed = async eventId => {
    const response = await fetch(`${homeserver}/_matrix/client/v3/rooms/${encodeURIComponent(roomId)}/event/${encodeURIComponent(eventId)}`, {headers: {Authorization: `Bearer ${alice.getAccessToken()}`}})
    const {sender, content} = await response.json()
    return {roomId, sender, content}
  }
  const said = async body => pushed((await bob.sendTextMessage(roomId, body)).event_id)
  const old = bob.getRoom(roomId).getLiveTimeline().getEvents().find(event => event.getContent().body === 'written before achat existed')

  await bob.getCrypto().forceDiscardSession(roomId) // so that message's key is only in the backup

  await page.goto(app)
  await signIn()
  await unlock()
  await said('the first with a key of its own')
  await page.getByRole('link', {name: /Secret plans.*the first with a key/s}).waitFor()

  // A page of this address without the app, to read from beside it, as a service worker does.
  const beside = await context.newPage()
  await beside.goto(`${app}/icon-192.png`)
  await beside.addScriptTag({url: `${app}/sw/decrypt.js`})
  const read = push => beside.evaluate(async given => (await self.decryptMessage(given)) ?? null, push)
  const text = async push => (await read(push))?.content.body

  const open = await said('read while achat is open')
  // Who made a key can take the engine a moment longer than the key itself.
  await until('the message to be readable', async () => await text(open) === 'read while achat is open')
  step('a message can be read with the engine’s keys while achat is open')
  const restored = await pushed(old.getId())
  assert.equal(await text(restored), 'written before achat existed')
  assert.equal(await read({...restored, onlyCertain: true}), null, 'its key came from the backup, so nobody can say who made it')

  await leaveAchat(page, gate)
  const later = await said('read while achat is closed')
  const before = await beside.evaluate(keyStore)
  assert.equal(await text(later), 'read while achat is closed')
  assert.deepEqual(await Promise.all(Array.from({length: 5}, () => text(later))), Array(5).fill('read while achat is closed'))
  assert.equal(await read({...later, sender: alice.getUserId(), onlyCertain: true}), null)
  assert.equal(await beside.evaluate(keyStore), before)
  step('and while it’s closed, several at once, without changing anything in the key store')

  await bob.getCrypto().forceDiscardSession(roomId)
  assert.equal(await read(await said('with a new key')), null)
  await page.goto(app)
  await page.getByRole('link', {name: /Secret plans.*with a new key/s}).waitFor()
  step('a message whose key isn’t here yet can’t be read, and achat gets it as usual')

  if (browserName === 'chromium') {
    await page.evaluate(async () => { await navigator.serviceWorker.ready })
    const worker = context.serviceWorkers()[0]
    assert.equal(await worker.evaluate(async given => (await self.decryptMessage(given)).content.body, await said('read by the service worker')), 'read by the service worker')
    step('the service worker itself can')
  }

  await openSettings(page)
  await shot('settings')
  await page.goBack()

  // Reading all the time must neither keep the keys on the device nor bring an empty store back.
  const reading = beside.evaluate(async given => {
    let reads = 0
    for (self.reading = true; self.reading; reads++) await self.decryptMessage(given).catch(() => {})
    return reads
  }, later)
  await signOut(page)
  const left = () => beside.evaluate(async () => (await indexedDB.databases()).map(({name}) => name).filter(name => name.includes('matrix-sdk-crypto')))
  await until('the keys to be gone', async () => (await left()).length === 0)
  await beside.evaluate(() => { self.reading = false })
  assert.ok(await reading > 10, 'it did read meanwhile')
  assert.deepEqual(await left(), [])
  step('signing out deletes the keys while they are being read')
}

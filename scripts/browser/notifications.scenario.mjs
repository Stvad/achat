// Signing out while notifications read the engine's keys (public/sw/decrypt.js): the keys have to go all the same, and mustn't come back. Browsers don't
// delete a database that somebody has open. What can be read, and when not, is in engine-tests/readForNotifications.test.ts.
import assert from 'node:assert/strict'
import {signOut, until} from './fixture.mjs'

export const everyFewHours = 'that signing out deletes the keys meanwhile has a fast test (sw-decrypt.fuzz.test.mjs)'

export const run = async ({page, context, app, homeserver, alice, bob, roomId, signIn, step}) => {
  await page.goto(app)
  await signIn()
  const {event_id: eventId} = await bob.sendTextMessage(roomId, 'the first with a key of its own')
  await page.getByRole('link', {name: /Secret plans.*the first with a key/s}).waitFor()
  const {sender, content} = await (await fetch(`${homeserver}/_matrix/client/v3/rooms/${encodeURIComponent(roomId)}/event/${encodeURIComponent(eventId)}`, {headers: {Authorization: `Bearer ${alice.getAccessToken()}`}})).json()

  // A page of this address without the app, to read from beside it, as a service worker does.
  const beside = await context.newPage()
  await beside.goto(`${app}/icon-192.png`)
  await beside.addScriptTag({url: `${app}/sw/decrypt.js`})
  const message = {roomId, sender, content}
  await until('the message to be readable', () => beside.evaluate(async given => (await self.decryptMessage(given))?.content.body === 'the first with a key of its own', message))
  const reading = beside.evaluate(async given => {
    let reads = 0
    for (self.reading = true; self.reading; reads++) await self.decryptMessage(given).catch(() => {})
    return reads
  }, message)
  await signOut(page)
  const left = () => beside.evaluate(async () => (await indexedDB.databases()).map(({name}) => name).filter(name => name.includes('matrix-sdk-crypto')))
  await until('the keys to be gone', async () => (await left()).length === 0)
  await beside.evaluate(() => { self.reading = false })
  assert.ok(await reading > 10, 'it did read meanwhile')
  assert.deepEqual(await left(), [])
  step('signing out deletes the keys while they are being read')
}

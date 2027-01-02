// Keys come in messages from device to device. The homeserver deletes those before the position that it's asked from, so nothing may ask
// from a position whose messages the engine hasn't stored (src/engine/onlineAsks.ts).
import assert from 'node:assert/strict'
import {until, untilKey} from './fixture.mjs'

export const everyFewHours = 'that no key is lost has a test with the real engine (keysKept.test.ts), and here it’s with a browser’s own storage'

/** In the page: up to where the engine has stored what came, and whether it has a key that's surely its sender's. */
const storedPosition = async () => {
  const answer = request => new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
  const {name} = (await indexedDB.databases()).find(({name}) => name.endsWith('::matrix-sdk-crypto')) ?? {}
  if (!name) return 0
  const database = await answer(indexedDB.open(name))
  const position = await answer(database.transaction('core').objectStore('core').get('next_batch_token'))
  database.close()
  return position ? Number(JSON.parse(atob(position))) : 0
}

export const run = async ({page, context, app, gate, homeserver, alice, bob, roomId, signIn, unlock, step}) => {
  const beside = await context.newPage()
  await beside.goto(`${app}/icon-192.png`)
  await beside.addScriptTag({url: `${app}/sw/decrypt.js`})
  const wrong = []
  /** For each time that the engine asked from a position, what it had stored by then. How many there are depends on how quick all is, so
   *  what's waited for is that it asked where that matters. */
  const checks = []
  let [isBroken, tries, furthest] = [false, 0, 0]
  gate.meddle = async ({method, path, body}) => {
    const {pathname, searchParams} = new URL(path, 'http://x')
    if (!pathname.endsWith('/sync')) return undefined
    if (method === 'GET') {
      if (searchParams.has('since')) wrong.push(`${pathname} from ${searchParams.get('since')}`)
      return undefined
    }
    const {since} = JSON.parse(body).extensions?.to_device ?? {}
    // Asked of the page before the server hears of it.
    if (since) {
      furthest = Math.max(furthest, Number(since))
      const check = beside.evaluate(storedPosition).then(stored => { if (!(Number(since) <= stored)) wrong.push(`the engine, from ${since} with ${stored} stored`) })
      checks.push(check)
      await check.catch(() => {}) // looked at in the end
    }
    if (!isBroken) return undefined
    tries++
    return {status: 502, json: {}}
  }
  const say = async body => {
    await bob.getCrypto().forceDiscardSession(roomId)
    const {event_id: eventId} = await bob.sendTextMessage(roomId, body)
    const {sender, content} = await (await fetch(`${homeserver}/_matrix/client/v3/rooms/${encodeURIComponent(roomId)}/event/${encodeURIComponent(eventId)}`, {headers: {Authorization: `Bearer ${alice.getAccessToken()}`}})).json()
    return {roomId, sender, content}
  }
  /** The messages for this device that wait on the server and that the engine hasn't stored. Those that it has may still be there, and can go
   *  at any time. Asking from where it is deletes only them. */
  const waiting = async () => (await (await fetch(`${homeserver}/_matrix/client/unstable/org.matrix.simplified_msc3575/sync?timeout=0`, {
    method: 'POST', headers: {Authorization: `Bearer ${gate.token}`, 'Content-Type': 'application/json'}, body: JSON.stringify({conn_id: 'test', extensions: {to_device: {enabled: true, since: String(await beside.evaluate(storedPosition))}}}),
  })).json()).extensions.to_device.events.map(event => JSON.stringify(event))

  await page.goto(app)
  await signIn()
  await unlock()
  const first = await say('the first')
  await untilKey(beside, 'its key', first, {mayBeUnsure: true}) // it can come from the backup sooner than from Bob
  await page.goto('about:blank')
  const message = await say('while achat was closed')
  const before = await waiting()
  assert.ok(before.length > 0)
  // achat is opened for a moment, twice, and its sync never gets through.
  isBroken = true
  for (let opened = 0; opened < 2; opened++) {
    tries = 0
    const had = checks.length
    await page.goto(app)
    await page.getByRole('link', {name: /Secret plans/}).waitFor()
    await until('it to have tried for a while, also from a position', () => tries >= 4 && checks.length > had, 20_000)
    await page.goto('about:blank')
    if (!opened) await say('more comes meanwhile')
  }
  const after = await waiting()
  assert.deepEqual(before.filter(one => !after.includes(one)), [], 'the server still has them all, whatever else has come')
  assert.ok(after.length > before.length)
  isBroken = false
  const storedBefore = await beside.evaluate(storedPosition)
  await page.goto(app)
  await untilKey(beside, 'the key', message, {mayBeUnsure: true})
  await until('the engine to have asked from beyond what it had, now that it gets through', () => furthest > storedBefore, 20_000)
  await Promise.all(checks)
  assert.deepEqual(wrong, [])
  assert.ok(await beside.evaluate(storedPosition) > 0, 'what the engine has stored is a position of the server’s')
  step('a key that couldn’t be fetched yet stays on the server')
}

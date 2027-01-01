// What a notification can say of an encrypted message: the service worker's own reader (public/sw/decrypt.js) with the engine's real key store, whose form
// nobody promises. All that can be wrong with a message is in scripts/sw-decrypt.fuzz.test.mjs, with keys made there.
import {readFileSync} from 'node:fs'
import {expect, it} from 'vitest'
import {answerOf} from './databases.ts'
import {people, soon} from './achat.ts'
import {keysInBackup} from './shared.ts'

it('reads what the engine has a key for, says nothing certain of a restored one or of somebody else’s, and changes nothing', async () => {
  const {alice, bob, roomId, open, phone} = await people()
  const old = bob.getRoom(roomId)!.getLiveTimeline().getEvents().find(event => event.getContent().body === 'written before achat existed')!.getId()!
  await keysInBackup(alice, 1)
  await bob.getCrypto()!.forceDiscardSession(roomId) // so that message's key is only in the backup
  const {chat, untilItHas, untilBobKnowsIt, unlock, stop} = await open()
  await Promise.all([untilItHas(roomId), untilBobKnowsIt()])
  await unlock()

  const worker = {} as {decryptMessage(message: object, say?: (...why: string[]) => void): Promise<{content: {body: string}} | null | undefined>}
  new Function('self', 'indexedDB', readFileSync('public/sw/decrypt.js', 'utf8'))(worker, phone.databases)
  /** As the homeserver would push it. */
  const pushed = async (eventId: string) => {
    const {sender, content} = await alice.http.authedRequest('GET' as never, `/rooms/${encodeURIComponent(roomId)}/event/${encodeURIComponent(eventId)}`) as {sender: string; content: object}
    return {roomId, sender, content}
  }
  const say = async (body: string) => pushed((await bob.sendTextMessage(roomId, body)).event_id)
  const read = async (message: object) => (await worker.decryptMessage(message))?.content.body ?? null
  const surely = async (message: object) => read({...message, onlyCertain: true})

  const first = await say('with a key of its own')
  // Who made a key can take the engine a moment longer than the key itself.
  await soon(async () => expect(await surely(first)).toBe('with a key of its own'))
  expect(await surely({...first, sender: alice.getUserId()}), 'whoever passes it off as theirs').toBeNull()

  chat.messages(roomId)
  const restored = await pushed(old)
  await soon(async () => expect(await read(restored)).toBe('written before achat existed'))
  expect(await surely(restored), 'its key came from the backup, so nobody can say who made it').toBeNull()

  await stop()
  const keys = async () => {
    const {name, version} = (await phone.databases.databases()).find(one => one.name!.endsWith('::matrix-sdk-crypto'))!
    const database = await answerOf(phone.databases.open(name!))
    const stores = [...database.objectStoreNames]
    const all = await Promise.all(stores.map(store => answerOf(database.transaction(store).objectStore(store).getAll())))
    database.close()
    return JSON.stringify([version, stores, all])
  }
  const before = await keys()
  const closed = await say('while achat is closed')
  expect(await Promise.all(Array.from({length: 5}, () => surely(closed)))).toEqual(Array(5).fill('while achat is closed'))
  await bob.getCrypto()!.forceDiscardSession(roomId)
  expect(await read(await say('with a key that isn’t here'))).toBeNull()
  expect(await keys()).toBe(before)
})

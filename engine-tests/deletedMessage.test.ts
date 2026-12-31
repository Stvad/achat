// Whether the service worker finds in the engine's own database that a message was deleted (public/sw/decrypt.js). A reminder about it says no words then.
import {readFileSync} from 'node:fs'
import {expect, it} from 'vitest'
import {people, soon} from './achat.ts'

it('knows of a deleted message what the engine knows, encrypted or not', async () => {
  const {alice, bob, roomId, open, phone} = await people()
  const {room_id: plain} = await alice.createRoom({name: 'Garden', invite: [bob.getUserId()!]})
  await bob.joinRoom(plain)
  const {chat, untilItHas, untilBobKnowsIt} = await open()
  await Promise.all([untilItHas(roomId), untilItHas(plain), untilBobKnowsIt()])
  const worker = {} as {wasDeleted(message: {roomId: string; eventId: string}): Promise<boolean>; keptMessage(message: object): Promise<unknown>}
  new Function('self', 'indexedDB', readFileSync('public/sw/decrypt.js', 'utf8'))(worker, phone.databases)
  await Promise.all([roomId, plain].map(async room => {
    const {event_id: eventId} = await bob.sendTextMessage(room, 'for nobody')
    await soon(async () => {
      expect(chat.messages(room).at(-1)?.body).toBe('for nobody')
      expect(await worker.keptMessage({roomId: room, eventId, sender: bob.getUserId(), mayBePlain: true}), 'on this device').toBeTruthy()
    })
    expect(await worker.wasDeleted({roomId: room, eventId})).toBe(false)
    await bob.redactEvent(room, eventId)
    await soon(async () => expect(await worker.wasDeleted({roomId: room, eventId})).toBe(true))
  }))
  expect(await worker.wasDeleted({roomId, eventId: '$never-heard-of'})).toBe(false)
})

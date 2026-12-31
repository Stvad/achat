// What can't get to anybody any more because the room was closed for a newer one just then: nothing of it is lost without a word. What achat then offers is in
// src/features/unsent.test.tsx and src/app/Replaced.test.tsx.
import type {MatrixClient} from 'matrix-js-sdk'
import {expect, it} from 'vitest'
import {people, soon} from './achat.ts'
import {encryption} from './shared.ts'

const setUp = async () => {
  const all = await people()
  const {alice, bob} = all
  /** The new one says that it goes on from this one. */
  const close = async (who: MatrixClient, id: string, name: string) => {
    const {room_id: next} = await bob.createRoom({name, invite: [alice.getUserId()!], initial_state: [encryption], creation_content: {predecessor: {room_id: id, event_id: '$the-last-one'}}})
    await who.sendStateEvent(id, 'm.room.tombstone' as never, {body: 'This room has been replaced', replacement_room: next} as never, '')
    return next
  }
  const bobReads = (id: string) => bob.getRoom(id)!.getLiveTimeline().getEvents()
  return {...all, close, bobReads}
}

it('tells of what waited for a connection and got into a closed room, until that’s settled', async () => {
  const {alice, roomId, open, phone, close, bobReads} = await setUp()
  const {chat, untilItHas, stop} = await open()
  await untilItHas(roomId)
  await soon(() => expect(chat.messages(roomId).length).toBeGreaterThan(0))
  phone.network.setOnline(false)
  const words = ['see you at eight', 'bring the cake']
  for (const body of words) await chat.sendText(roomId, {body})
  await soon(() => expect(chat.messages(roomId).map(({body}) => body)).toEqual(expect.arrayContaining(words)))
  const next = await close(alice, roomId, 'Secret plans') // on another device. She made the room, so the server takes whatever she writes there.
  await alice.joinRoom(next)
  phone.network.setOnline(true)
  await soon(() => expect(bobReads(roomId).map(event => event.getContent().body)).toContain('bring the cake'))

  const tooLate = () => chat.replaced.tooLate(roomId)
  await soon(() => expect([chat.room(roomId)!.sentTooLate, tooLate().map(({body}) => body)]).toEqual([true, words]))
  chat.replaced.settle(tooLate()[0]!)
  await soon(() => expect(tooLate().map(({body}) => body)).toEqual(['bring the cake']))
  chat.replaced.settle(tooLate()[0]!)
  await soon(() => expect([chat.room(roomId)!.sentTooLate, tooLate()]).toEqual([false, []]))

  // To the engine, a change is the latest message, and it's from after the closing.
  const cake = bobReads(roomId).find(event => event.getContent().body === 'bring the cake')!.getId()!
  const now = {msgtype: 'm.text', body: 'bring the big cake'}
  await alice.sendEvent(roomId, 'm.room.message' as never, {...now, body: `* ${now.body}`, 'm.new_content': now, 'm.relates_to': {rel_type: 'm.replace', event_id: cake}} as never)
  await soon(() => expect(chat.messages(roomId).map(({body}) => body)).toContain('bring the big cake'))
  await soon(() => expect(chat.replaced.by(roomId)).toMatchObject({next: {address: next}, joined: true, confirmed: true}))
  await soon(() => expect(chat.room(roomId)).toMatchObject({replaced: true, leftBehind: true, sentTooLate: false}))
  await expect(chat.sendText(roomId, {body: 'anybody here?'})).rejects.toThrow('This chat is closed')
  await chat.sendText(next, {body: 'see you at eight'})
  await soon(() => expect(bobReads(next).map(event => event.getContent().body)).toContain('see you at eight'))

  await stop()
  const again = await open()
  await again.untilItHas(next)
  await soon(() => expect(again.chat.live()).toBe(true))
  await soon(() => expect(again.chat.room(roomId)).toMatchObject({leftBehind: true, sentTooLate: false}))
  await soon(() => expect(again.chat.messages(roomId).length).toBeGreaterThan(0))
  expect(again.chat.replaced.tooLate(roomId)).toEqual([])
})

it('keeps what a closed room refused, also after a restart, until somebody lets go of it', async () => {
  const {alice, bob, open, phone, close, bobReads} = await setUp()
  const {room_id: lake} = await bob.createRoom({name: 'Lake house', invite: [alice.getUserId()!], initial_state: [encryption]})
  await alice.joinRoom(lake)
  const {chat, untilItHas, cutOff} = await open()
  await untilItHas(lake)
  await soon(() => expect(chat.room(lake)!.encrypted).toBe(true))
  chat.messages(lake)
  const held = Promise.withResolvers<void>()
  phone.network.between = async (request, send) => {
    if (request.url.includes('/send/m.room.')) await held.promise
    return send(request)
  }
  await chat.sendText(lake, {body: 'look at this'})
  // Closing alone keeps nobody from writing there. Element also asks for more rights.
  const rights = await bob.getStateEvent(lake, 'm.room.power_levels', '')
  await bob.sendStateEvent(lake, 'm.room.power_levels' as never, {...rights, events_default: 50} as never, '')
  await close(bob, lake, 'Lake house')
  await soon(() => expect(chat.room(lake)!.replaced).toBe(true))
  held.resolve()
  const refused = (of: typeof chat) => of.outbox.failed(lake).map(({body}) => body)
  await soon(() => expect(refused(chat)).toEqual(['look at this']))
  phone.network.between = null
  cutOff()

  const again = await open()
  await again.untilItHas(lake)
  again.chat.messages(lake)
  await soon(() => expect(refused(again.chat)).toEqual(['look at this']))
  const [message] = again.chat.outbox.failed(lake)
  expect([again.chat.outbox.canRetry(message!), again.chat.outbox.canDrop(message!)]).toEqual([false, true])
  await again.chat.outbox.drop(message!)
  await soon(() => expect(refused(again.chat)).toEqual([]))
  expect(bobReads(lake).map(event => event.getContent().body)).not.toContain('look at this')
})

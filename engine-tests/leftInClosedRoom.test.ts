// What can't get to anybody any more because the room was closed for a newer one just then: nothing of it is lost without a word. What achat then offers is in
// src/features/unsent.test.tsx and src/app/Replaced.test.tsx.
import type {MatrixClient} from 'matrix-js-sdk'
import {expect, it} from 'vitest'
import {pause, people, soon} from './achat.ts'
import {hold, isSend} from './network.ts'
import {encryption, eventsIn} from './shared.ts'

const setUp = async () => {
  const all = await people()
  const {alice, bob} = all
  /** The new one says that it goes on from this one. */
  const close = async (who: MatrixClient, id: string, name: string) => {
    const {room_id: next} = await bob.createRoom({name, invite: [alice.getUserId()!], initial_state: [encryption], creation_content: {predecessor: {room_id: id, event_id: '$the-last-one'}}})
    await who.sendStateEvent(id, 'm.room.tombstone' as never, {body: 'This room has been replaced', replacement_room: next} as never, '')
    return next
  }
  const bobReads = (id: string) => eventsIn(bob, id).map(event => event.getContent().body)
  return {...all, close, bobReads}
}

it('tells of what waited for a connection and got into a closed room, until that’s settled', async () => {
  const {alice, bob, roomId, open, phone, close, bobReads} = await setUp()
  const {chat, untilItHas, untilHerOtherAppKnowsIt, stop} = await open()
  await Promise.all([untilItHas(roomId), untilHerOtherAppKnowsIt()])
  await soon(() => expect(chat.messages(roomId).length).toBeGreaterThan(0))
  phone.network.setOnline(false)
  const words = ['see you at eight', 'bring the cake']
  for (const body of words) await chat.sendText(roomId, {body})
  await soon(() => expect(chat.messages(roomId).map(({body}) => body)).toEqual(expect.arrayContaining(words)))
  const next = await close(alice, roomId, 'Secret plans') // on another device. She made the room, so the server takes whatever she writes there.
  await alice.joinRoom(next)
  phone.network.setOnline(true)
  await soon(() => expect(bobReads(roomId)).toContain('bring the cake'))

  const tooLate = () => chat.replaced.tooLate(roomId)
  await soon(() => expect([chat.room(roomId)!.sentTooLate, tooLate().map(({body}) => body)]).toEqual([true, words]))
  chat.replaced.settle(tooLate()[0]!)
  await soon(() => expect(tooLate().map(({body}) => body)).toEqual(['bring the cake']))
  chat.replaced.settle(tooLate()[0]!)
  await soon(() => expect([chat.room(roomId)!.sentTooLate, tooLate()]).toEqual([false, []]))

  // To the engine, a change is the latest message, and it's from after the closing.
  const cake = eventsIn(bob, roomId).find(event => event.getContent().body === 'bring the cake')!.getId()!
  const now = {msgtype: 'm.text', body: 'bring the big cake'}
  await alice.sendEvent(roomId, 'm.room.message' as never, {...now, body: `* ${now.body}`, 'm.new_content': now, 'm.relates_to': {rel_type: 'm.replace', event_id: cake}} as never)
  await soon(() => expect(chat.messages(roomId).map(({body}) => body)).toContain('bring the big cake'))
  await soon(() => expect(chat.replaced.by(roomId)).toMatchObject({next: {address: next}, joined: true, confirmed: true}))
  await soon(() => expect(chat.room(roomId)).toMatchObject({replaced: true, leftBehind: true, sentTooLate: false}))
  await expect(chat.sendText(roomId, {body: 'anybody here?'})).rejects.toThrow('This chat is closed')
  await chat.sendText(next, {body: 'see you at eight'})
  await soon(() => expect(bobReads(next)).toContain('see you at eight'))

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
  const letGo = hold(phone, isSend)
  await chat.sendText(lake, {body: 'look at this'})
  await letGo.asked
  // Closing alone keeps nobody from writing there. Element also asks for more rights.
  const rights = await bob.getStateEvent(lake, 'm.room.power_levels', '')
  await bob.sendStateEvent(lake, 'm.room.power_levels' as never, {...rights, events_default: 50} as never, '')
  await close(bob, lake, 'Lake house')
  await soon(() => expect(chat.room(lake)!.replaced).toBe(true))
  letGo()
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
  expect(bobReads(lake)).not.toContain('look at this')
})

// The engine keeps a copy of a room's state for 30 seconds from when it got it, also of one that was on its way while the room got closed.
it('knows where a closed room goes on also when the engine still has its state from before', async () => {
  const {alice, roomId, open, phone, close} = await setUp()
  const {chat, engine, untilItHas} = await open()
  await untilItHas(roomId)
  await pause(1000) // what achat asks by itself has had its answer
  await alice.setRoomTopic(roomId, 'Cake') // so that the engine drops the copy it has
  const [isAsked, isClosed] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()]
  phone.network.between = async (request, send) => {
    const answer = await send(request)
    if (!new URL(request.url).pathname.endsWith(`/rooms/${encodeURIComponent(roomId)}/state`)) return answer
    isAsked.resolve()
    await isClosed.promise
    return answer
  }
  await soon(async () => {
    void engine.rpc.room_state.eventsRaw({room_id: roomId, event_type: 'm.room.create'})
    await Promise.race([isAsked.promise, pause(200).then(() => { throw new Error('The engine still has a copy') })])
  })
  const next = await close(alice, roomId, 'Secret plans')
  await soon(() => expect(chat.room(roomId)!.replaced).toBe(true))
  isClosed.resolve()
  await soon(() => expect(chat.replaced.by(roomId)?.next?.address).toBe(next))
})

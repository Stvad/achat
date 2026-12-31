// Rooms that were closed for a newer one: where they go on, as the server and the engine have it. What the screen makes of that is in
// src/app/Replaced.test.tsx, and what nobody can be made to believe in src/chat/replaced.test.ts.
import {expect, it} from 'vitest'
import {soon} from './achat.ts'
import {encryption} from './shared.ts'
import {together} from './together.ts'

const moving = async () => {
  const all = await together()
  const {start, alice, bob} = all
  const me = alice.getUserId()!
  const roomFor = async (before: string | null, over: object = {}) => (await bob.createRoom({
    name: 'Secret plans', initial_state: [encryption], ...before && {creation_content: {predecessor: {room_id: before, event_id: '$the-last-one'}}}, ...over,
  } as never)).room_id
  const close = (who: typeof bob, id: string, next: string) => who.sendStateEvent(id, 'm.room.tombstone' as never, {body: 'This room has been replaced', replacement_room: next} as never, '')
  const achat = await start()
  /** One of Bob's, where he may do that. */
  const his = async (name: string) => {
    const id = await roomFor(null, {name, invite: [me]})
    await alice.joinRoom(id)
    await achat.untilItHas(id)
    return id
  }
  const look = (address: string, via: string[]) => achat.chat.joining.look({kind: 'room', address, via, messageId: null})
  return {...all, ...achat, me, roomFor, his, close, look}
}

it('goes on in the new room once she’s invited and joins, and the old one steps back', async () => {
  const {chat, say, got, untilItHas, me, roomFor, close, look, alice, bob, roomId} = await moving()
  const next = await roomFor(roomId)
  await close(alice, roomId, next) // the server would take whatever she writes there: she made it
  const closing = await soon(() => {
    const found = chat.replaced.by(roomId)
    if (!found?.next) throw new Error('Nothing says that it’s closed')
    return found
  })
  expect(closing).toMatchObject({next: {address: next, via: ['localhost']}, by: {id: me, me: true}, joined: false, confirmed: false})
  await expect(say('half a thought')).rejects.toThrow('This chat is closed')
  const {via} = closing.next!
  await expect(look(next, via), 'the server says nothing about it').rejects.toThrow()
  await expect(chat.joining.join({address: next, via})).rejects.toThrow('That room doesn’t let you in.')

  await bob.invite(next, me)
  await soon(() => expect(chat.room(next)?.invited).toBe(true))
  expect(await look(next, via)).toMatchObject({name: 'Secret plans', people: 1, access: 'open'})
  await chat.joining.join({address: next, via})
  await untilItHas(next)
  await soon(() => expect(chat.replaced.by(roomId)).toMatchObject({joined: true, confirmed: true}))
  await say('half a thought', next)
  await soon(() => expect(got('half a thought', next)).toBe(1))
  expect(got('half a thought'), 'and not in the old one').toBe(0)
  await soon(() => expect([chat.room(roomId)?.leftBehind, chat.room(next)?.leftBehind, chat.replaced.before(next)]).toEqual([true, false, roomId]))
})

it('doesn’t take a room for the next one if only one of the two says so', async () => {
  const {chat, untilItHas, me, his, roomFor, close, alice, bob, roomId} = await moving()
  const [garden, cellar] = await Promise.all([his('Garden'), his('Cellar')])
  const party = await roomFor(roomId, {name: 'Garden party', invite: [me]}) // it says that it replaces another one
  const lookalike = await roomFor(null, {name: 'Cellar', invite: [me]})
  await alice.joinRoom(party)
  await untilItHas(party)
  await Promise.all([close(bob, garden, party), close(bob, cellar, lookalike)])
  await soon(() => expect(chat.replaced.by(garden)).toMatchObject({joined: true, confirmed: false, by: {id: bob.getUserId(), me: false}}))
  await soon(() => expect(chat.replaced.by(cellar)?.joined).toBe(false))
  await chat.joining.join({address: lookalike, via: ['localhost']})
  await soon(() => expect(chat.replaced.by(cellar)).toMatchObject({joined: true, confirmed: false}))
  expect([garden, cellar].map(id => chat.room(id)?.leftBehind)).toEqual([false, false])
  expect([party, lookalike].map(chat.replaced.before)).toEqual([null, null])
})

it('says before she joins that the new room isn’t encrypted', async () => {
  const {chat, his, roomFor, close, look, bob} = await moving()
  const lake = await his('Lake house')
  const pier = await roomFor(lake, {name: 'Lake house', preset: 'public_chat', initial_state: []})
  await close(bob, lake, pier)
  await soon(() => expect(chat.replaced.by(lake)?.next?.address).toBe(pier))
  expect(await look(pier, ['localhost'])).toMatchObject({name: 'Lake house', encrypted: false, access: 'open'})
  await chat.joining.join({address: pier, via: ['localhost']})
  await soon(() => expect([chat.room(lake)?.leftBehind, chat.room(pier)?.encrypted, chat.replaced.before(pier)]).toEqual([true, false, lake]))
})

// An extension that a conversation carries: one person adds it, the other is asked, and it acts only there. What the pages about it say is in
// src/features/extensions, and which decisions count in src/app/extensions/own.test.ts.
import {expect, it} from 'vitest'
import {deviceOf, people, soon, untilItKnows} from './achat.ts'
import {extend, linking} from './extending.ts'
import {encryption} from './shared.ts'

const [FIRST, SECOND] = ['https://cake.example/1', 'https://cake.example/2']
const cake = (href: string) => linking('cake', href)

/** Bob, who made the workshop, and Alice, who may not change its extensions. She's in there. */
const workshop = async () => {
  const all = await people()
  const {alice, bob, friend, open} = all
  const {room_id: room} = await bob.createRoom({name: 'Workshop', invite: [alice.getUserId()!], initial_state: [encryption]})
  await alice.joinRoom(room)
  const his = await deviceOf(friend).open()
  await his.untilItHears()
  const achat = await open()
  await his.untilItHas(room)
  await untilItKnows(his, achat)
  const hers = extend(achat)
  await hers.enter(room)
  return {...all, room, achat, hers, his}
}

it('asks the other one, shows the very code, and once it’s on it works there and nowhere else, until she makes it her own, and signing out leaves nothing of either', async () => {
  const {roomId: elsewhere, room, phone, achat: {chat}, hers, his, open} = await workshop()
  await his.chat.roomExtensions.put(room, cake(FIRST))
  await hers.untilIn(room, 'new')
  expect([hers.ran, hers.linksIn(room, 'cake')]).toEqual([[], []])
  expect(await chat.roomExtensions.mayChange(room)).toBe(false)
  const {source, writtenBy, addedBy, trustIssue} = await hers.turnOn(room)
  expect({source, writtenBy, addedBy, trustIssue}).toEqual({
    source: cake(FIRST).source, writtenBy: expect.stringMatching(/^bob/), addedBy: null, trustIssue: expect.objectContaining({text: 'Sent from a device its owner hasn’t verified'}),
  })
  await hers.enter(elsewhere)
  expect([room, elsewhere].map(each => hers.linksIn(each, 'bring cake'))).toEqual([[FIRST], []])
  await hers.close()

  const without = extend(await open(), '?safe')
  await without.enter(room)
  await without.untilIn(room, 'safe')
  expect([without.ran, without.linksIn(room, 'cake')]).toEqual([[], []])
  await without.close()

  const last = await open()
  const {hasRunExtensions, forgetExtensions} = last.page.achat
  const again = extend(last)
  const links = () => [room, elsewhere].map(each => again.linksIn(each, 'cake'))
  expect([again.ran, hasRunExtensions()], 'before its conversation opens').toEqual([[], false])
  await again.enter(room)
  await soon(() => expect(links()).toEqual([[FIRST], []]))

  await again.own.put({...cake(FIRST), rooms: null})
  await again.enter(elsewhere)
  await soon(() => expect(links(), 'everywhere, and once').toEqual([[FIRST], [FIRST]]))
  expect(again.stateIn(room)).toBe('own')

  const kept = async () => [...await phone.caches.keys(), ...Array.from({length: phone.localStorage.length}, (_, i) => phone.localStorage.key(i)!)].filter(name => name.includes('extension'))
  expect((await kept()).length).toBeGreaterThanOrEqual(2)
  await forgetExtensions()
  expect(await kept()).toEqual([])
  expect(hasRunExtensions(), 'so that nobody signs in on this page (src/app/App.test.tsx)').toBe(true)
})

it('goes on with the old version and asks about the new one, and stops one that was removed while the phone slept', async () => {
  const {bob, room, phone, hers, his} = await workshop()
  const {id} = await his.chat.roomExtensions.put(room, cake(FIRST))
  await hers.untilIn(room, 'new')
  await hers.turnOn(room)
  const now = () => hers.nowIn(room, 'cake')
  const {eventId} = await his.chat.roomExtensions.put(room, cake(SECOND), id)
  await soon(() => expect(now()).toEqual({state: 'changed', links: [FIRST]}))
  expect(hers.ran).toEqual([cake(FIRST).source])
  await hers.turnOn(room)
  expect(now()).toEqual({state: 'on', links: [SECOND]})

  phone.network.setOnline(false)
  const type = 'dev.achat.room.extension' as never
  await bob.sendStateEvent(room, type, {} as never, id)
  for (let i = 0; i < 40; i++) await bob.sendTextMessage(room, `dream ${i}`) // more than one sync brings, so the removal is in what's left out
  phone.network.setOnline(true)
  await soon(() => expect(now()).toEqual({state: null, links: []}))
  await bob.sendStateEvent(room, type, {event: eventId} as never, id)
  await soon(() => expect(now(), 'the same one again').toEqual({state: 'on', links: [SECOND]}))
})

// The engine keeps a copy of a room's state for 30 seconds.
it('has what the conversation carries now, also when the engine still has its state from before', async () => {
  const {bob, room, phone, hers, his, open} = await workshop()
  await his.chat.roomExtensions.put(room, cake(FIRST))
  await hers.untilIn(room, 'new')
  await hers.turnOn(room)
  const {id} = hers.only(room)
  await hers.close()
  const achat = await open()
  const again = extend(achat)
  const [isAsked, isOut] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()]
  let isFirst = true
  phone.network.between = async (request, send) => {
    const answer = await send(request)
    if (!isFirst || !new URL(request.url).pathname.endsWith(`/rooms/${encodeURIComponent(room)}/state`)) return answer
    isFirst = false
    isAsked.resolve()
    await isOut.promise
    return answer
  }
  const {room_state} = achat.engine.rpc
  const ask = room_state.eventsRaw
  const answers: Promise<unknown>[] = []
  room_state.eventsRaw = params => {
    const answer = ask(params)
    if (params.event_type === 'dev.achat.room.extension') answers.push(answer)
    return answer
  }
  void again.enter(room)
  await isAsked.promise
  await soon(() => expect(achat.chat.messages(room), 'open, so it tells of what comes').not.toEqual([]))
  await his.chat.roomExtensions.remove(room, id)
  await bob.sendTextMessage(room, 'no more cake')
  await soon(() => expect(achat.chat.messages(room).at(-1)?.body).toBe('no more cake'))
  isOut.resolve()
  await answers[0] // and achat, which asked, has it before this
  await soon(() => expect([achat.chat.roomExtensions.list(room), again.linksIn(room, 'bring cake')]).toEqual([[], []]))
})

// The state of a conversation that wasn't opened since the start can only come from the server.
it('doesn’t call one on that was removed and offered again, also before the conversation is open, and has one on where she isn’t any more until she turns it off', async () => {
  const {alice, bob, room, hers, his, open} = await workshop()
  const on = ({own}: typeof hers) => own.ofRooms.on().map(({id}) => id)
  const offer = async () => {
    const {id} = await his.chat.roomExtensions.put(room, cake(FIRST))
    await soon(() => expect(hers.only(room).id).toBe(id))
    await hers.turnOn(room)
    return id
  }
  const first = await offer()
  await his.chat.roomExtensions.remove(room, first)
  await hers.untilIn(room, null)
  const second = await offer()
  expect(on(hers), 'what she said yes to').toEqual([first, second])
  await hers.own.ofRooms.look()
  expect(on(hers)).toEqual([second])
  await hers.close()

  const again = extend(await open())
  await again.own.ofRooms.look()
  expect([on(again), again.ran]).toEqual([[second], []])
  await bob.kick(room, alice.getUserId()!)
  await soon(async () => {
    await again.own.ofRooms.look()
    expect(on(again)).toEqual([second])
  })
  again.own.ofRooms.turnOff(room, {id: second, eventId: again.own.ofRooms.on()[0].eventId})
  expect(on(again)).toEqual([])
})

it('has none of a conversation that she isn’t in any more', async () => {
  const {alice, bob, room, hers, his, achat: {chat}} = await workshop()
  await his.chat.roomExtensions.put(room, cake(FIRST))
  await hers.untilIn(room, 'new')
  await hers.turnOn(room)
  expect(await chat.roomExtensions.current(room)).toHaveLength(1)
  await bob.kick(room, alice.getUserId()!)
  await soon(() => expect([chat.roomExtensions.list(room), hers.linksIn(room, 'bring cake')]).toEqual([[], []]))
})

it('keeps what she decided about one that’s gone for a while: what was on works again, and what was off stays off', async () => {
  const {bob, room, hers, his, achat} = await workshop()
  await his.chat.roomExtensions.put(room, cake(FIRST))
  await hers.untilIn(room, 'new')
  await hers.turnOn(room)
  achat.chat.messages(room) // as its screen does
  const {id, eventId} = hers.only(room)
  const point = (content: object) => bob.sendStateEvent(room, 'dev.achat.room.extension' as never, content as never, id)
  const comesAndGoes = async (state: string) => {
    await point({})
    await soon(() => expect(hers.nowIn(room, 'bring cake')).toEqual({state: null, links: []}))
    await point({event: eventId})
    await soon(() => expect(hers.stateIn(room)).toBe(state))
  }
  await comesAndGoes('on')
  expect(hers.linksIn(room, 'bring cake')).toEqual([FIRST])
  await hers.extensions.turnOff(room, hers.only(room))
  await comesAndGoes('off')
  expect(hers.linksIn(room, 'bring cake')).toEqual([])
})

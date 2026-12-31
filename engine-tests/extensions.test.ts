// An extension that a conversation carries: one person adds it, the other is asked, and it acts only there. What the pages about it say is in
// src/features/extensions, and which decisions count in src/app/extensions/own.test.ts.
import {expect, it} from 'vitest'
import {deviceOf, people, soon} from './achat.ts'
import {extend, linking} from './extending.ts'
import {encryption} from './shared.ts'

const [FIRST, SECOND] = ['https://cake.example/1', 'https://cake.example/2']
const cake = (href: string) => ({name: 'Links', source: linking('cake', href)})

/** Bob, who made the workshop, and Alice, who may not change its extensions. She's in there. */
const workshop = async () => {
  const all = await people()
  const {alice, bob, friend, open} = all
  const {room_id: room} = await bob.createRoom({name: 'Workshop', invite: [alice.getUserId()!], initial_state: [encryption]})
  await alice.joinRoom(room)
  const achat = await open()
  await achat.untilServerKnowsIt() // or she couldn't read what his achat sends
  const his = await deviceOf(friend).open()
  await his.untilItHas(room)
  const hers = extend(achat)
  await hers.enter(room)
  return {...all, room, achat, hers, his}
}

it('asks the other one, shows the very code, and once it’s on it works there and nowhere else, also after a restart', async () => {
  const {roomId: elsewhere, room, achat: {chat}, hers, his, open} = await workshop()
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

  const again = extend(await open())
  expect(again.ran, 'before its conversation opens').toEqual([])
  await again.enter(room)
  await soon(() => expect(again.linksIn(room, 'cake')).toEqual([FIRST]))
})

it('stops the old version at once and asks about the new one, and stops one that was removed while the phone slept', async () => {
  const {bob, room, phone, hers, his} = await workshop()
  const {id} = await his.chat.roomExtensions.put(room, cake(FIRST))
  await hers.untilIn(room, 'new')
  await hers.turnOn(room)
  const now = () => hers.nowIn(room, 'cake')
  const {eventId} = await his.chat.roomExtensions.put(room, cake(SECOND), id)
  await soon(() => expect(now()).toEqual({state: 'changed', links: []}))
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

it('can be made her own, and is then there everywhere, and once, and signing out leaves nothing of either', async () => {
  const {roomId: elsewhere, room, phone, achat, hers, his} = await workshop()
  const {hasRunExtensions, forgetExtensions} = achat.page.achat
  await his.chat.roomExtensions.put(room, cake(FIRST))
  await hers.untilIn(room, 'new')
  expect(hasRunExtensions()).toBe(false)
  await hers.turnOn(room)
  await hers.own.put({...cake(FIRST), rooms: null})
  await hers.enter(elsewhere)
  await soon(() => expect([room, elsewhere].map(each => hers.linksIn(each, 'cake'))).toEqual([[FIRST], [FIRST]]))
  expect(hers.stateIn(room)).toBe('own')

  const kept = async () => [...await phone.caches.keys(), ...Array.from({length: phone.localStorage.length}, (_, i) => phone.localStorage.key(i)!)].filter(name => name.includes('extension'))
  expect((await kept()).length).toBeGreaterThanOrEqual(2)
  await forgetExtensions()
  expect(await kept()).toEqual([])
  expect(hasRunExtensions(), 'so that nobody signs in on this page (src/app/App.test.tsx)').toBe(true)
})

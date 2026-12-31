// A person's own extension: added on one device, asked about once on the other, and off on both at once. And one yes or no to a conversation's extension, which counts on
// both. Every order in which that can happen is in src/app/extensions/own.test.ts, and what the page about them says in src/features/extensions.
import {expect, it} from 'vitest'
import {messageWith} from '../shared/extension.ts'
import {people, soon} from './achat.ts'
import {extend, linking} from './extending.ts'
import {eventsIn} from './shared.ts'

const [FIRST, SECOND, OTHER] = ['https://cake.example/1', 'https://cake.example/2', 'https://cake.example/other']
const [WORDS, LIST] = ['bring cake', '/account_data/dev.achat.extensions']
const cake = (href: string) => linking('cake', href)

it('has one of her own on each device that she let have it, and both follow each other', async () => {
  const {bob, roomId: room, newRoom, phone, open, another} = await people()
  const {id: workshop} = await newRoom('Workshop')
  const first = await open()
  await first.unlock()
  let isSaved = false
  phone.network.between = async (request, send) => {
    const answer = await send(request)
    if (request.method !== 'PUT' || !request.url.endsWith(LIST)) return answer
    isSaved = true
    return new Promise(() => {})
  }
  const before = extend(first)
  await before.own.put({...cake(FIRST), rooms: null})
  await soon(() => expect(before.linksIn(workshop, WORDS)).toEqual([FIRST]))
  await soon(() => expect(isSaved).toBe(true))
  before.leave() // before it hears that. It has to know the list for its own, or the others hear of nothing it decides.
  phone.network.between = null

  const again = await open()
  const hers = extend(again)
  await soon(() => expect(hers.linksIn(workshop, WORDS)).toEqual([FIRST]))
  const tablet = await another().open()
  await tablet.unlock()
  const there = extend(tablet)
  const asked = await soon(() => {
    const list = there.own.asking()
    expect(list?.items).toHaveLength(1)
    return list!
  })
  expect([there.ran, there.linksIn(workshop, WORDS)]).toEqual([[], []])
  expect(await there.own.codeAsked(asked.items[0])).toBe(cake(FIRST).source)
  await there.own.accept(asked, new Set([asked.items[0].id]))
  await soon(() => expect(there.linksIn(workshop, WORDS)).toEqual([FIRST]))

  const [{id}] = hers.own.list()
  const links = () => [workshop, room].map(each => there.linksIn(each, WORDS))
  hers.own.turnOff(id)
  await soon(() => expect(links()).toEqual([[], []]))
  hers.own.turnOn(hers.own.list()[0])
  await soon(() => expect(links()).toEqual([[FIRST], [FIRST]]))
  hers.own.setRooms(id, [room])
  await soon(() => expect(links()).toEqual([[], [FIRST]]))
  hers.own.setRooms(id, null)
  await soon(() => expect(links()).toEqual([[FIRST], [FIRST]]))

  // As “Send it to somebody” does, who gets exactly what was shown (src/features/extensions/send.test.tsx).
  const message = messageWith(cake(FIRST).source)!
  await again.chat.sendText(workshop, {body: message})
  await soon(() => expect(eventsIn(bob, workshop).map(event => event.getContent().body)).toContain(message))
  await hers.close()

  const last = await open()
  const safe = extend(last, '?safe')
  await soon(() => expect(safe.own.state(id).kind).toBe('safe'))
  expect([last.page.achat.hasRunExtensions(), safe.linksIn(workshop, WORDS)], 'none was even begun').toEqual([false, []])
})

it('takes a yes or a no to a conversation’s one for both devices, also to a version that she makes herself, and once she has left', async () => {
  const {alice, open, another} = await people()
  const [{room_id: party}, {room_id: picnic}, phone, tablet] = await Promise.all([alice.createRoom({name: 'Party'}), alice.createRoom({name: 'Picnic'}), open(), another().open()])
  await phone.unlock()
  await tablet.unlock()
  const [hers, there] = [extend(phone), extend(tablet)]
  await hers.own.put({...linking('pie', OTHER, 'Other'), rooms: null})
  await soon(() => expect(there.own.asking()?.items).toHaveLength(1))

  // On a device that doesn't follow the others yet, a yes counts only there.
  await phone.chat.roomExtensions.put(picnic, cake(OTHER))
  await there.enter(picnic)
  await there.untilIn(picnic, 'new')
  await there.turnOn(picnic)
  expect(there.own.isUntold()).toBe(true)
  await hers.enter(picnic)
  await hers.untilIn(picnic, 'new')
  const asked = there.own.asking()!
  await there.own.accept(asked, new Set(asked.items.map(({id}) => id)))
  await hers.untilIn(picnic, 'on')
  expect(there.own.isUntold()).toBe(false)

  await hers.enter(party)
  const one = await phone.chat.roomExtensions.put(party, cake(FIRST))
  await hers.turnOn(party)
  await there.enter(party)
  await soon(() => expect(there.nowIn(party, WORDS)).toEqual({state: 'on', links: [FIRST]}))
  there.extensions.turnOff(party, there.only(party))
  await hers.untilIn(party, 'off')
  expect(hers.linksIn(party, WORDS)).toEqual([])
  await hers.turnOn(party)
  await soon(() => expect(there.nowIn(party, WORDS)).toEqual({state: 'on', links: [FIRST]}))
  const two = await phone.chat.roomExtensions.put(party, cake(SECOND), one.id)
  await hers.turnOn(party)
  await soon(() => expect(there.nowIn(party, WORDS)).toEqual({state: 'on', links: [SECOND]}))

  await alice.leave(party)
  await soon(() => expect(phone.chat.room(party)).toBeFalsy())
  const isOn = () => there.own.ofRooms.on().some(({roomId}) => roomId === party)
  expect(isOn()).toBe(true)
  hers.extensions.turnOff(party, two)
  await soon(() => expect(isOn()).toBe(false))
})

// A call from another app leaves a trace, although achat can't take one: both kinds, encrypted or not, whether the chat is open or not. The words are in
// src/features/happenings.test.ts, those of a notification in scripts/message-notification.test.mjs.
import {expect, it} from 'vitest'
import {people, soon, type Achat} from './achat.ts'
import {plainText} from './shared.ts'

const CALL = ['m.call.invite', {call_id: 'a', party_id: 'b', version: '1', lifetime: 60_000, offer: {type: 'offer', sdp: 'v=0'}}] as const
const elementCall = () => ['org.matrix.msc4075.rtc.notification', {'m.mentions': {room: true, user_ids: []}, notification_type: 'ring', sender_ts: Date.now(), lifetime: 30_000}] as const

it('shows both kinds of call at once and in their place, one that’s deleted no more, and all again after a restart', async () => {
  const {alice, bob, roomId: secret, open, phone} = await people()
  await bob.setDisplayName('Bob')
  const {room_id: garden} = await alice.createRoom({name: 'Garden', invite: [bob.getUserId()!]})
  await bob.joinRoom(garden)
  await plainText(bob, garden, 'shall we talk?')
  const call = async (room: string, [type, content]: readonly [string, object]) => (await bob.sendEvent(room, type as never, content as never)).event_id
  const happened = ({chat}: Achat, room: string) => () => chat.happenings(room).map(({kind, person, after}) => `${person.name} ${kind} after ${chat.messages(room).find(({id}) => id === after)?.body}`)

  /** Nothing may wait for the server, which can take forever. */
  const asked: string[] = []
  phone.network.between = (request, send) => {
    if (request.url.includes('/relations/')) asked.push(request.url)
    return send(request)
  }
  const achat = await open()
  const {chat, untilItHas, untilBobKnowsIt, unlock, stop} = achat
  await untilItHas(garden)
  await unlock()
  await untilBobKnowsIt()
  const inGarden = happened(achat, garden)
  const [joined, first, later] = ['Bob joined after undefined', 'Bob called after shall we talk?', 'Bob called after I’ll try the other way']
  await soon(() => expect(inGarden()).toEqual([joined]))
  await call(garden, CALL)
  await soon(() => expect(inGarden()).toEqual([joined, first]))
  await plainText(bob, garden, 'I’ll try the other way')
  await soon(() => expect(chat.messages(garden)).toHaveLength(2))
  await call(garden, elementCall())
  await soon(() => expect(inGarden()).toEqual([joined, first, later]))
  const second = await call(garden, elementCall())
  await soon(() => expect(inGarden()).toEqual([joined, first, later, later]))
  await bob.redactEvent(garden, second)
  await soon(() => expect(inGarden()).toEqual([joined, first, later]))

  // In an encrypted one that wasn't opened, one between two people counts as unread.
  await soon(() => expect(chat.room(secret)!.unread).toBe(1))
  await call(secret, CALL)
  await soon(() => expect(chat.room(secret)!.unread).toBe(2))
  await call(secret, elementCall())
  const calls = ['Bob called after written before achat existed', 'Bob called after written before achat existed']
  await soon(() => expect(happened(achat, secret)()).toEqual([expect.stringMatching(/joined/), ...calls]))
  await chat.reading.markRead(secret)
  await soon(() => expect(chat.room(secret)!.unread).toBe(0))

  await stop()
  const again = await open()
  await again.untilItHas(garden)
  await soon(() => expect(happened(again, garden)()).toEqual([joined, first, later]))
  expect(asked).toEqual([])
})

// Ones that the server also gives to those who come later, for a while (MSC4354). Element Call may send its notices like that, and the engine gets them in another
// way than the usual ones, or in both.
it('shows a “sticky” call at once, and once, encrypted or not, and after a restart', async () => {
  const {alice, bob, roomId: secret, open} = await people()
  await bob.setDisplayName('Bob')
  const {room_id: garden} = await alice.createRoom({name: 'Garden', invite: [bob.getUserId()!]})
  await bob.joinRoom(garden)
  const first = await open()
  await Promise.all([first.untilItHas(garden), first.untilItHas(secret), first.untilBobKnowsIt()])
  const [type, content] = elementCall()
  const call = async (room: string, key: object) => {
    const {event_id: id} = await bob._unstable_sendStickyEvent(room, 60_000, null, type as never, {...content, ...key} as never)
    const served = await alice.http.authedRequest('GET' as never, `/rooms/${encodeURIComponent(room)}/event/${encodeURIComponent(id)}`)
    expect(served, 'or this tests nothing').toMatchObject({msc4354_sticky: expect.anything(), type: room === secret ? 'm.room.encrypted' : type})
  }
  const lines = ({chat}: Achat, room: string) => [...chat.messages(room).map(({body}) => body), ...chat.happenings(room).map(({kind, after}) => `${kind} after ${chat.messages(room).find(({id}) => id === after)?.body}`)]
  const calls = (achat: Achat, room: string) => lines(achat, room).filter(line => line.startsWith('called'))
  await Promise.all([garden, secret].map(async room => {
    const wanted: string[] = []
    await bob.sendTextMessage(room, 'shall we talk?')
    await soon(() => expect(lines(first, room)).toContain('shall we talk?'))
    let last = 'shall we talk?'
    // The engine keeps only the newest with the same key.
    for (const [name, key] of [['one', {msc4354_sticky_key: 'call'}], ['another with its key', {msc4354_sticky_key: 'call'}], ['one without a key', {}]] as const) {
      await call(room, key)
      wanted.push(`called after ${last}`)
      await soon(() => expect(calls(first, room), name).toEqual(wanted))
      // Once this is here, too, a second copy would be.
      await bob.sendTextMessage(room, last = `after ${name}`)
      await soon(() => expect(lines(first, room)).toContain(last))
      expect(calls(first, room), name).toEqual(wanted)
    }
  }))
  const before = [garden, secret].map(room => calls(first, room))
  await first.stop()
  const again = await open()
  await Promise.all([again.untilItHas(garden), again.untilItHas(secret)])
  await Promise.all([garden, secret].map(async room => bob.sendTextMessage(room, 'after a restart')))
  await soon(() => { for (const room of [garden, secret]) expect(lines(again, room)).toContain('after a restart') })
  await soon(() => expect([garden, secret].map(room => calls(again, room))).toEqual(before))
})

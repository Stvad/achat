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

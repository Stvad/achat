// What an extension keeps for everybody in an encrypted conversation, as extensions/cheers.js does: both see it, also after a restart, nobody's is lost when two change it
// at once, and it makes nothing unread, sends no notification and shows as no message. How achat puts values together is in src/chat/values.test.ts.
import {expect, it} from 'vitest'
import {deviceOf, people, soon, type Started} from './achat.ts'

const NAME = 'cheers/count'
interface Sent {event_id: string; type: string; content: {'m.relates_to'?: {rel_type?: string}}}

/** The button, on somebody's device. */
const cheers = ({chat, me}: Started, room: string) => {
  const counts = () => chat.values.of(room, NAME)?.map(({personId, value}) => [personId, Number(value)] as const)
  return {
    /** Null until it's known. */
    all: () => counts()?.reduce((sum, [, count]) => sum + count, 0) ?? null,
    press: () => chat.values.put(room, NAME, (counts()!.find(([who]) => who === me.session.user_id)?.[1] ?? 0) + 1),
  }
}

it('adds up what two people press at once, tells the server and nobody else, and goes on after a restart and on a new device', async () => {
  const {alice, bob, friend, friendsRecoveryKey, homeserver, roomId: secret, newRoom, open} = await people()
  const {id: room, say} = await newRoom('Workshop')
  const [hers, his] = await Promise.all([open(), deviceOf(friend).open()])
  await Promise.all([hers.unlock(), his.unlockWith(friendsRecoveryKey)])
  await Promise.all([hers.untilBobKnowsIt(), hers.untilItHas(room), his.untilItHas(room)])
  for (const {chat} of [hers, his]) chat.messages(room)
  const [her, him] = [cheers(hers, room), cheers(his, room)]
  const all = () => [her, him].map(each => each.all())
  await soon(() => expect(all()).toEqual([0, 0]))
  await her.press()
  await soon(() => expect(all()).toEqual([1, 1]))
  await Promise.all([her, her, her, him, him].map(each => each.press()))
  await soon(() => expect(all()).toEqual([6, 6]))

  // What the server has: nothing that it can read, and nothing to notify anybody of.
  const ask = async <Answer>(who: typeof alice, path: string) => (await fetch(`${homeserver}/_matrix/client/v3/${path}`, {headers: {Authorization: `Bearer ${who.getAccessToken()}`}})).json() as Promise<Answer>
  const sent = async () => (await ask<{chunk: Sent[]}>(alice, `rooms/${encodeURIComponent(room)}/messages?dir=b&limit=50`)).chunk.filter(({content}) => content['m.relates_to']?.rel_type === 'm.replace')
  const values = await sent()
  expect(values.map(({type}) => type), 'what’s pressed quickly goes together').toEqual(['m.room.encrypted', 'm.room.encrypted', 'm.room.encrypted'])
  const notified = await Promise.all([alice, bob].map(async who => (await ask<{notifications: {event: Sent}[]}>(who, 'notifications?limit=50')).notifications.map(({event}) => event.event_id)))
  expect(values.filter(({event_id: id}) => notified.flat().includes(id))).toEqual([])

  const rooms = () => hers.chat.rooms().filter(({id}) => [room, secret].includes(id)).map(({id, unread}) => ({id, unread}))
  await bob.sendTextMessage(secret, 'this is newer')
  await soon(() => expect(rooms()[0].id).toBe(secret))
  const before = rooms()
  await him.press()
  await soon(() => expect(all()).toEqual([7, 7]))
  expect(rooms()).toEqual(before)
  await say('a message after it')
  await soon(() => expect(hers.chat.room(room)).toMatchObject({unread: before.find(({id}) => id === room)!.unread + 1, preview: expect.stringContaining('a message after it')}))
  // The engine takes whatever somebody sends for having read all before it, but not this.
  const {unread} = hers.chat.room(room)!
  await her.press()
  await soon(() => expect(all()).toEqual([8, 8]))
  expect(hers.chat.room(room)!.unread).toBe(unread)
  await hers.stop()

  const again = await open()
  await again.untilItHas(room)
  again.chat.messages(room)
  await soon(() => expect(cheers(again, room).all()).toBe(8))
  await soon(() => expect(again.chat.messages(room).map(({body}) => body)).toEqual(['a message after it']))

  const fresh = await deviceOf(friend).open()
  await fresh.untilItHas(room)
  await soon(() => expect(fresh.chat.messages(room).map(({kind}) => kind), 'only what’s a message').toEqual(['undecryptable']))
  await fresh.unlockWith(friendsRecoveryKey)
  await soon(() => expect(cheers(fresh, room).all()).toBe(8))
  await cheers(fresh, room).press()
  await soon(() => expect(cheers(again, room).all()).toBe(9))
})

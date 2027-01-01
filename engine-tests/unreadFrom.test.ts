// Marking a chat as unread from a message on, on this device and on another one. That the screen then opens there, and doesn't undo the mark by itself where
// it's on the screen, is in src/app/opening.test.tsx and src/app/Timeline.test.tsx, and what the menu does in src/features/unreadFrom.test.ts.
import {expect, it} from 'vitest'
import {type Achat, people, soon} from './achat.ts'
import {plainText} from './shared.ts'

const LINES = 60

it('opens there again, on every device, until it’s read there or elsewhere, and a new message changes nothing', async () => {
  const {alice, bob, open, another} = await people()
  const {room_id: room} = await alice.createRoom({name: 'Lake house', invite: [bob.getUserId()!]})
  await bob.joinRoom(room)
  const ids: string[] = []
  for (let i = 1; i <= LINES; i++) ids[i] = (await (await plainText(i % 10 ? bob : alice, room, `line ${i}.`)).json() as {event_id: string}).event_id
  const start = async (opened: Promise<Achat>) => {
    const achat = await opened
    await achat.untilItHas(room)
    const {chat} = achat
    await soon(() => expect(chat.messages(room).at(-1)?.eventId).toBe(ids.at(-1)))
    return {
      chat,
      /** Whether the list has the mark, and where the chat would open. */
      now: async () => [chat.room(room)!.markedUnread, await chat.reading.firstUnread(room)],
      readAll: () => chat.reading.markRead(room, chat.messages(room).at(-1)),
    }
  }
  const phone = await start(open())
  await phone.readAll()
  await soon(async () => expect(await phone.now()).toEqual([false, null]))
  await phone.chat.marks.unread(room, ids[30])
  await soon(async () => expect(await phone.now()).toEqual([true, ids[30]])) // also if it's her own
  await phone.readAll()
  await soon(async () => expect(await phone.now()).toEqual([false, null]))

  const tablet = await start(another().open())
  await soon(async () => expect(await tablet.now()).toEqual([false, null]))
  const position = await soon(async () => {
    const now = await phone.chat.reading.position(room)
    expect(now, 'its own receipt has come back').toContain(ids.at(-1))
    return now
  })
  await tablet.chat.marks.unread(room, ids[41])
  await soon(async () => expect(await phone.now()).toEqual([true, ids[41]]))
  expect(await phone.chat.reading.position(room), 'an open chat hears of it by that').not.toBe(position)
  await plainText(bob, room, 'one more')
  await soon(() => expect(phone.chat.messages(room).at(-1)?.body).toBe('one more'))
  expect(await phone.now()).toEqual([true, ids[41]])
  // Somebody reads on from there. The server was told of more long ago.
  await phone.chat.reading.markRead(room, phone.chat.messages(room).find(({eventId}) => eventId === ids[45]))
  await soon(() => expect([phone, tablet].map(({chat}) => chat.room(room)!.markedUnread)).toEqual([false, false]))
  await phone.readAll()
  await soon(async () => expect([await phone.now(), await tablet.now()]).toEqual([[false, null], [false, null]]))
})

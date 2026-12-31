// What's proven to have been read in threads. Notifications go by that (src/features/messageNotifications.tsx), and what's gone doesn't come back.
import {expect, it} from 'vitest'
import {people, soon} from './achat.ts'
import {sendInThread} from './shared.ts'

/** Two replies come while achat is closed, `meanwhile` something is done elsewhere, and achat opens. From then on the engine doesn't get to know what notifies:
 *  it looks at one message after the other, and the server doesn't answer that. */
const reopened = async (meanwhile: (thread: {read(eventId: string, threadId?: string): Promise<void>; answer(): Promise<unknown>; remove(eventId: string): Promise<unknown>; replies: readonly string[]; root: string}) => Promise<unknown>) => {
  const {alice, bob, homeserver, phone, open, newRoom} = await people()
  const {id: room, say} = await newRoom('Lake house')
  const root = await say('who brings the boat?')
  const before = await open()
  await before.untilItHas(room)
  await soon(() => expect(before.chat.live()).toBe(true))
  await before.stop()
  const replies: string[] = []
  for (const body of ['a small one', 'a big one']) replies.push((await sendInThread(bob, room, root, body)).event_id)
  await meanwhile({
    root, replies,
    read: async (eventId, threadId) => {
      const {status} = await fetch(`${homeserver}/_matrix/client/v3/rooms/${encodeURIComponent(room)}/receipt/m.read/${encodeURIComponent(eventId)}`,
        {method: 'POST', headers: {Authorization: `Bearer ${alice.getAccessToken()}`}, body: JSON.stringify({thread_id: threadId})})
      expect(status).toBe(200)
    },
    answer: () => sendInThread(alice, room, root, 'mine is bigger'),
    remove: eventId => bob.redactEvent(room, eventId),
  })
  const held = Promise.withResolvers<void>()
  phone.network.between = async (request, send) => {
    if (request.url.includes('/context/')) await held.promise
    return send(request)
  }
  const {chat} = await open()
  await soon(() => expect(chat.live()).toBe(true))
  return {chat, room, root, replies, goOn: () => held.resolve()}
}

it('nothing says that a thread was read while achat doesn’t know yet what’s new there', async () => {
  const {chat, room, root, replies, goOn} = await reopened(async () => {})
  expect(await chat.threads.areRead(room, replies)).toBe(false)
  goOn()
  await soon(() => expect(chat.threads.news(room)).toMatchObject([{threadId: root, eventId: replies[1], notifying: 2}]))
  expect(await chat.threads.areRead(room, replies)).toBe(false)
})

it('of two replies only the one is read that somebody has got to elsewhere', async () => {
  const {chat, room, replies, goOn} = await reopened(({read, replies, root}) => read(replies[0]!, root))
  await soon(async () => expect(await chat.threads.areRead(room, replies.slice(0, 1))).toBe(true))
  goOn()
  await soon(() => expect(chat.threads.news(room)).toMatchObject([{eventId: replies[1], notifying: 1}]))
  expect(await chat.threads.areRead(room, replies)).toBe(false)
  expect(await chat.threads.areRead(room, replies.toReversed()), 'in whichever order they came').toBe(false)
})

it('both are read once somebody has read to the end elsewhere, although achat doesn’t know them yet', async () => {
  const {chat, room, replies} = await reopened(({read, replies, root}) => read(replies[1]!, root))
  await soon(async () => expect(await chat.threads.areRead(room, replies)).toBe(true))
})

it('or has answered there', async () => {
  const {chat, room, replies} = await reopened(({answer}) => answer())
  await soon(async () => expect(await chat.threads.areRead(room, replies)).toBe(true))
})

it('one that was deleted needn’t be read, and the one before it still does', async () => {
  const {chat, room, replies, goOn} = await reopened(({remove, replies}) => remove(replies[1]!))
  await soon(async () => expect(await chat.threads.areRead(room, replies.slice(1))).toBe(true))
  goOn()
  await soon(() => expect(chat.threads.news(room)).toMatchObject([{eventId: replies[0], notifying: 1}]))
  expect(await chat.threads.areRead(room, replies)).toBe(false)
})

it('one that the server doesn’t have holds up nobody', async () => {
  const {chat, room, replies} = await reopened(({read, replies, root}) => read(replies[1]!, root))
  await soon(async () => expect(await chat.threads.areRead(room, [`$${'x'.repeat(43)}`, ...replies])).toBe(true))
})

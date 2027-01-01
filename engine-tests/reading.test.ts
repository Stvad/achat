// What's proven to have been read. Notifications go by that (src/features/messageNotifications.tsx), and what's gone doesn't come back.
import {expect, it} from 'vitest'
import {soon} from './achat.ts'
import {type Lake, LOOKUPS, reopened} from './reopened.ts'

const twoReplies = async ({reply}: Lake) => [await reply('a small one'), await reply('a big one')] as const

it('nothing says that a thread was read while achat doesn’t know yet what’s new there', async () => {
  const {chat, room, root, happened: replies, staysUnread, areRead, goOn} = await reopened(twoReplies, LOOKUPS)
  await staysUnread(replies, root)
  goOn()
  await soon(() => expect(chat.threads.news(room)).toMatchObject([{threadId: root, eventId: replies[1], notifying: 2}]))
  expect([await areRead(replies, root), await areRead(replies)]).toEqual([false, false])
})

it('of two replies only the one is read that somebody has got to elsewhere', async () => {
  const {root, happened: replies, areRead, staysUnread} = await reopened(async lake => {
    const replies = await twoReplies(lake)
    await lake.read(replies[0], lake.root)
    return replies
  }, LOOKUPS)
  await soon(async () => expect(await areRead(replies.slice(0, 1), root)).toBe(true))
  await staysUnread(replies, root)
  expect(await areRead(replies.toReversed(), root), 'in whichever order they came').toBe(false)
})

it('both are read once somebody has read to the end elsewhere', async () => {
  const {root, happened: replies, areRead, goOn} = await reopened(async lake => {
    const replies = await twoReplies(lake)
    await lake.read(replies[1], lake.root)
    return replies
  }, LOOKUPS)
  await soon(async () => expect(await areRead(replies.slice(1), root), 'the very one').toBe(true))
  goOn()
  await soon(async () => expect(await areRead(replies, root)).toBe(true))
  await soon(async () => expect(await areRead(replies), 'also if the notification couldn’t say where they were').toBe(true))
})

it('or has answered there', async () => {
  const {root, happened: replies, areRead, goOn} = await reopened(async lake => {
    const replies = await twoReplies(lake)
    await lake.answer()
    return replies
  }, LOOKUPS)
  goOn()
  await soon(async () => expect(await areRead(replies, root)).toBe(true))
})

it('one that was deleted needn’t be read, and the one before it still does', async () => {
  const {root, happened: replies, areRead, staysUnread} = await reopened(async lake => {
    const replies = await twoReplies(lake)
    await lake.bob.redactEvent(lake.room, replies[1])
    return replies
  }, LOOKUPS)
  await soon(async () => expect(await areRead(replies.slice(1), root)).toBe(true))
  await staysUnread(replies, root)
})

it('one that the server doesn’t have holds up nobody', async () => {
  const {root, happened: replies, areRead, goOn} = await reopened(async lake => {
    const replies = await twoReplies(lake)
    await lake.read(replies[1], lake.root)
    return replies
  }, LOOKUPS)
  goOn()
  await soon(async () => expect(await areRead([...replies, `$${'x'.repeat(43)}`], root)).toBe(true))
})

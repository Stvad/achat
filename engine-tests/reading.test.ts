// What's proven to have been read. Notifications go by that (src/features/messageNotifications.tsx), and what's gone doesn't come back.
import {expect, it} from 'vitest'
import {people, soon} from './achat.ts'
import {refusal} from './network.ts'
import {sendInThread} from './shared.ts'

const JUST_NOW = 500
/** Something happens while achat is closed, and then it opens. From then on the server doesn't answer requests that `isHeld` names, until `goOn`. Those in `isRefused` fail. */
const reopened = async <T>(meanwhile: (lake: Awaited<ReturnType<typeof lakeHouse>>) => Promise<T>, {isHeld, isRefused}: {isHeld: RegExp; isRefused?: (happened: T) => string}) => {
  const lake = await lakeHouse()
  const {open, phone, room} = lake
  const before = await open()
  await Promise.all([before.untilItHas(room), before.untilBobKnowsIt(), before.untilHerOtherAppKnowsIt()])
  await soon(() => expect(before.chat.live()).toBe(true))
  await before.stop()
  const happened = await meanwhile(lake)
  const held = Promise.withResolvers<void>()
  phone.network.between = async (request, send) => {
    const url = decodeURIComponent(request.url)
    if (isRefused && url.includes(`/event/${isRefused(happened)}`)) return refusal(500, 'M_UNKNOWN')
    if (isHeld.test(url)) await held.promise
    return send(request)
  }
  const {chat} = await open()
  await soon(() => expect(chat.live()).toBe(true))
  const areRead = (eventIds: readonly string[], threadId?: string | null) => chat.notifications.areRead({roomId: room, threadId, eventIds})
  /** Asked again and again for a while, as notifications do. */
  const staysUnread = async (...asked: Parameters<typeof areRead>) => {
    for (const end = Date.now() + 4000; Date.now() < end; await new Promise(resolve => setTimeout(resolve, 100))) /* eslint-disable-line tests/no-waiting -- nothing says that it stays so */ expect(await areRead(...asked)).toBe(false)
  }
  return {...lake, chat, happened, areRead, staysUnread, goOn: () => held.resolve()}
}
const lakeHouse = async () => {
  const all = await people()
  const {alice, bob, homeserver, newRoom} = all
  const {id: room, say} = await newRoom('Lake house')
  const root = await say('who brings the boat?')
  return {
    ...all, room, root, say,
    reply: async (body: string, more: object = {}) => (await bob.sendEvent(room, 'm.room.message' as never, {msgtype: 'm.text', body, 'm.relates_to': {rel_type: 'm.thread', event_id: root}, ...more} as never)).event_id,
    answer: () => sendInThread(alice, room, root, 'mine is bigger'),
    /** On another device. */
    read: async (eventId: string, threadId: string) => {
      const {status} = await fetch(`${homeserver}/_matrix/client/v3/rooms/${encodeURIComponent(room)}/receipt/m.read/${encodeURIComponent(eventId)}`,
        {method: 'POST', headers: {Authorization: `Bearer ${alice.getAccessToken()}`}, body: JSON.stringify({thread_id: threadId})})
      expect(status).toBe(200)
    },
  }
}
type Lake = Awaited<ReturnType<typeof lakeHouse>>

/** Then the engine doesn't get to know what notifies: it looks at one message after the other. */
const LOOKUPS = {isHeld: /\/context\//}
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

it('nor does what a program said in passing, but it does once that was made an answer', async () => {
  const {root, happened: answer, staysUnread} = await reopened(async ({reply, bob, room}) => {
    const answer = await reply('Looking…', {msgtype: 'm.notice'})
    await bob.sendEvent(room, 'm.room.message' as never, {msgtype: 'm.text', body: '* At nine', 'm.new_content': {msgtype: 'm.text', body: 'At nine'}, 'm.relates_to': {rel_type: 'm.replace', event_id: answer}} as never)
    return answer
  }, LOOKUPS)
  await staysUnread([answer], root)
})

it('the server isn’t asked for the same again and again, however often notifications want to know', async () => {
  let asked = 0
  const {root, happened: {last}, areRead, phone} = await reopened(async ({reply, read, root, say}) => {
    const first = await reply('a small one')
    for (let i = 0; i < 40; i++) await say(`filler ${i}`)
    const last = await reply('a big one')
    await read(first, root)
    return {first, last}
  }, {isHeld: /\/(context|messages)/})
  const {between} = phone.network
  phone.network.between = async (request, send) => {
    if (request.url.includes('/event/')) asked++
    return between!(request, send)
  }
  const all = Array.from({length: 200}, () => areRead([last], root))
  expect(new Set(await Promise.all(all))).toEqual(new Set([false]))
  expect(asked).toBeLessThan(5)
})

it('goes by when a message was sent, also where the engine can’t load it and says when it was read', async () => {
  const {root, happened: {last}, staysUnread} = await reopened(async ({reply, read, root, say}) => {
    const first = await reply('a small one')
    for (let i = 0; i < 40; i++) await say(`filler ${i}`)
    const last = await reply('a big one')
    await new Promise(resolve => setTimeout(resolve, JUST_NOW)) // eslint-disable-line tests/no-waiting -- so that it was read later than the last one was sent
    await read(first, root)
    return {first, last}
  }, {isHeld: /\/(context|messages)/, isRefused: ({first}) => first})
  await staysUnread([last], root)
})

it('what’s in the room itself is as sure, although its number is too low while the engine loads what it has missed', async () => {
  const {chat, room, happened: said, areRead, staysUnread, read, goOn} = await reopened(async ({say, reply}) => {
    const said = [await say('I do.'), await say('Or not.')]
    for (let i = 0; i < 30; i++) await reply(`filler ${i}`)
    return said
  }, {isHeld: /\/(context|messages)/})
  // Now and then the engine still has the one from before achat was closed.
  expect(chat.room(room)!.unreadInRoom, 'this is what it’s about').toBeLessThan(said.length)
  await staysUnread(said, null)
  goOn()
  await soon(() => expect(chat.room(room)!.unreadInRoom).toBeGreaterThanOrEqual(said.length))
  expect(await areRead(said, null)).toBe(false)
  await read(said[1]!, 'main')
  await soon(async () => expect(await areRead(said, null)).toBe(true))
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
// Only for trying.

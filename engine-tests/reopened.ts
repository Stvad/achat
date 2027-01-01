// For the tests of what's proven to have been read: a room with a thread, and something that happened there while achat was closed.
import {expect} from 'vitest'
import {people, soon} from './achat.ts'
import {refusal} from './network.ts'
import {sendInThread} from './shared.ts'

/** Something happens while achat is closed, and then it opens. From then on the server doesn't answer requests that `isHeld` names, until `goOn`. Those in `isRefused` fail. */
export const reopened = async <T>(meanwhile: (lake: Awaited<ReturnType<typeof lakeHouse>>) => Promise<T>, {isHeld, isRefused}: {isHeld: RegExp; isRefused?: (happened: T) => string}) => {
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
export const LOOKUPS = {isHeld: /\/context\//}
export const twoReplies = async ({reply}: Lake) => [await reply('a small one'), await reply('a big one')] as const

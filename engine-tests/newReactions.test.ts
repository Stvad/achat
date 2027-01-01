// Reactions to her messages that she hasn't seen: what the list of rooms says of them, and until when. The way to them in a chat, and that one on the screen
// is seen, is in src/features/newReactions/newReactions.test.tsx.
import type {MatrixClient} from 'matrix-js-sdk'
import {expect, it} from 'vitest'
import {type Achat, people, soon} from './achat.ts'
import {inTens, keysInBackup, plainText, post, sendInThread} from './shared.ts'

const LATER = 40

const start = async () => {
  const all = await people()
  const {alice, bob} = all
  await bob.setDisplayName('Anna')
  const {room_id: lake} = await alice.createRoom({name: 'Lake house', invite: [bob.getUserId()!]})
  await bob.joinRoom(lake)
  return {
    ...all, lake,
    say: async (client: MatrixClient, text: string) => (await (await plainText(client, lake, text)).json() as {event_id: string}).event_id,
    /** As other apps do: nothing in it says whose message it's for. */
    react: async (room: string, about: string, key: string) => (await bob.sendEvent(room, 'm.reaction' as never, {'m.relates_to': {rel_type: 'm.annotation', event_id: about, key}} as never)).event_id,
    /** On another device of hers. */
    readElsewhere: async (id: string) => {
      const {status} = await post(`${alice.baseUrl}/_matrix/client/v3/rooms/${encodeURIComponent(lake)}/receipt/m.read/${encodeURIComponent(id)}`, alice.getAccessToken())
      expect(status).toBe(200)
    },
  }
}
const listed = ({chat}: Achat, room: string, key: string, text: string) => soon(() => expect(chat.room(room)!.newReaction).toMatchObject({who: 'Anna', key, text}))
const unseen = ({chat}: Achat, room: string) => chat.newReactions.unseen(room).map(({key, eventId, threadId}) => [key, eventId, threadId])

it('says in the list who reacted with what to which message, from any app, also in a thread and however far back, and has it until it was seen', async () => {
  const {alice, bob, roomId: secret, lake, say, react, readElsewhere, open} = await start()
  const mine = await say(alice, 'See you at 8')
  const root = await say(bob, 'Who brings the boat?')
  const {event_id: reply} = await sendInThread(alice, lake, root, 'Carol does')
  await inTens(LATER, n => say(bob, `line ${n}.`))
  const sealed = (await alice.sendTextMessage(secret, 'nobody knows')).event_id
  await keysInBackup(alice, 2)
  await readElsewhere(await say(bob, 'That’s all'))
  const achat = await open()
  const {chat} = achat
  await achat.unlock()
  await Promise.all([achat.untilItHas(lake), achat.untilItHas(secret)])
  await soon(() => expect(chat.room(lake)!.preview).toContain('That’s all'))
  expect(chat.rooms().map(({newReaction}) => newReaction)).toEqual([null, null])

  await react(lake, mine, '❤️')
  await listed(achat, lake, '❤️', 'See you at 8')
  expect(chat.room(lake)!.unread, 'it’s no message').toBe(0)
  /** Then the list says who reacted, in place of the last message (src/features/roomWords.ts). */
  const isNewest = (room: string) => chat.room(room)!.newReaction!.at > chat.room(room)!.lastActivity
  expect(isNewest(lake)).toBe(true)
  await react(secret, sealed, '🎉')
  await listed(achat, secret, '🎉', 'nobody knows')
  expect(isNewest(secret)).toBe(true)
  await say(bob, 'Bring a jacket')
  await soon(() => expect(chat.room(lake)).toMatchObject({preview: expect.stringContaining('Bring a jacket'), unread: 1, newReaction: {key: '❤️'}}))
  expect(isNewest(lake), 'something newer was said').toBe(false)

  // The room comes on the screen, and then the message.
  chat.messages(lake)
  chat.newReactions.lookingAt(lake)
  await soon(() => expect(chat.room(lake)!.newReaction).toBeNull())
  expect(unseen(achat, lake)).toEqual([['❤️', mine, null]])
  chat.newReactions.seen(lake, mine)
  await soon(() => expect(unseen(achat, lake)).toEqual([]))
  chat.newReactions.lookingAt(null)
  await react(lake, reply, '👍')
  await listed(achat, lake, '👍', 'Carol does')
  expect(unseen(achat, lake)).toEqual([['👍', reply, root]])
})

it('has one that came while achat was closed, until the room was read on another device', async () => {
  const {alice, bob, lake, say, react, readElsewhere, open} = await start()
  const mine = await say(alice, 'See you at 8')
  let achat = await open()
  await achat.untilItHas(lake)
  await soon(() => expect(achat.chat.live()).toBe(true))
  achat.cutOff()
  await react(lake, mine, '👏')
  achat = await open()
  await listed(achat, lake, '👏', 'See you at 8')
  const last = await say(bob, 'Good night')
  await soon(() => expect(achat.chat.room(lake)).toMatchObject({preview: expect.stringContaining('Good night'), newReaction: {key: '👏'}}))
  await readElsewhere(last)
  await soon(() => expect(achat.chat.room(lake)!.newReaction).toBeNull())
})

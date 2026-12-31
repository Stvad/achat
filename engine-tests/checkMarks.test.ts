// How far what Alice wrote got: `previewRead` is the mark in the list of rooms, `read` the one in a chat with one person, and `seenBy` the faces in a group.
// How those look, and what a tap on them says, is in src/app/RoomList.test.tsx and src/features/reading/Seen.test.tsx.
import type {MatrixClient} from 'matrix-js-sdk'
import {expect, it, onTestFinished} from 'vitest'
import {type Achat, people, soon} from './achat.ts'
import {device, encryption, plainText, post, sendInThread} from './shared.ts'

const start = async () => {
  const all = await people()
  const {alice, bob} = all
  await bob.setDisplayName('Anna')
  const room = async (name: string, others: MatrixClient[], options = {}) => {
    const {room_id: id} = await alice.createRoom({name, invite: others.map(client => client.getUserId()!), ...options})
    for (const other of others) await other.joinRoom(id)
    return id
  }
  return {
    ...all, room,
    /** Chats with Bob alone. */
    chats: async (...options: object[]) => {
      const ids: string[] = []
      for (const [i, more] of options.entries()) ids.push(await room(`Chat ${i}`, [bob], {is_direct: true, ...more}))
      await alice.setAccountData('m.direct' as never, {[bob.getUserId()!]: ids} as never)
      return ids
    },
    say: async (id: string, text: string, client = alice) => (await (await plainText(client, id, text)).json() as {event_id: string}).event_id,
    read: async (id: string, eventId: string, client = bob) => {
      const {status} = await post(`${client.baseUrl}/_matrix/client/v3/rooms/${encodeURIComponent(id)}/receipt/m.read/${encodeURIComponent(eventId)}`, client.getAccessToken())
      expect(status).toBe(200)
    },
    react: async (id: string, eventId: string, client = bob) => (await client.sendEvent(id, 'm.reaction' as never, {'m.relates_to': {rel_type: 'm.annotation', event_id: eventId, key: '❤️'}} as never)).event_id,
  }
}
/** What the list says last of a room, and whether that was read. */
const listed = ({chat}: Achat, id: string, words: string, isRead: boolean | null) => soon(() => expect(chat.room(id)).toMatchObject({preview: expect.stringContaining(words), previewRead: isRead}))
/** The marks in an open chat, by what the messages say. */
const marksIn = ({chat}: Achat, id: string) => Object.fromEntries(chat.messages(id).filter(({mine}) => mine).map(({body, read}) => [body, read]))

it('says in the list what the other one has read, also from before this device was there, without the chat being open', async () => {
  const {bob, room, chats, say, read, react, open} = await start()
  const [boat, cabin, tent, attic, loft] = await chats({}, {}, {}, {}, {initial_state: [encryption]}) as [string, string, string, string, string]
  const group = await room('Lake house', [bob])
  await read(boat, await say(boat, 'I’ll row'))
  const keys = await say(cabin, 'Where are the keys?')
  const tarp = await say(tent, 'The tent is dry again')
  const saw = await say(attic, 'Who has the saw?')
  await say(attic, 'Or a hammer?')
  await read(loft, await say(loft, 'The window is open'))
  await say(group, 'Friday at 8')
  const achat = await open()
  await listed(achat, boat, 'I’ll row', true)
  await listed(achat, cabin, 'Where are the keys?', false)
  await listed(achat, loft, 'The window is open', true)
  await listed(achat, group, 'You: Friday at 8', null) // one sign can't say it for all

  await read(cabin, keys)
  await listed(achat, cabin, 'Where are the keys?', true)

  await listed(achat, tent, 'The tent is dry again', false)
  const heart = await react(tent, tarp)
  await soon(() => expect(achat.chat.room(tent)!.newReaction).toMatchObject({who: 'Anna', key: '❤️', text: 'The tent is dry again'}))
  await bob.redactEvent(tent, heart)
  await soon(() => expect(achat.chat.room(tent)!.newReaction).toBeNull())
  await listed(achat, tent, 'The tent is dry again', true) // a reaction says so, also once it's taken back
  await say(tent, 'And the pegs?')
  await listed(achat, tent, 'And the pegs?', false)

  // A new name reaches all rooms, and says nothing about them. The receipt in the boat comes after it, so once that's here, the name is too.
  await say(cabin, 'Under the mat?')
  const fence = await say(boat, 'Or you do')
  await listed(achat, cabin, 'Under the mat?', false)
  await listed(achat, boat, 'Or you do', false)
  await bob.setDisplayName('Anna B')
  await read(boat, fence)
  await listed(achat, boat, 'Or you do', true)
  await listed(achat, cabin, 'Under the mat?', false)

  // Nor does what somebody says in a thread say anything about the chat.
  await sendInThread(bob, attic, saw, 'Which one?')
  await soon(() => expect(achat.chat.threads.unread(attic, saw)).toBe(1))
  achat.chat.messages(attic)
  await soon(() => expect(marksIn(achat, attic)).toMatchObject({'Or a hammer?': false}))
})

it('changes the marks in an open chat as they read, says when that was, and nothing of what the server doesn’t have yet, also after a restart', async () => {
  const {alice, bob, chats, say, read, react, open, phone} = await start()
  const [cabin] = await chats({}) as [string]
  await read(cabin, await say(cabin, 'Where are the keys?'))
  const question = await say(cabin, 'Under the mat?')
  let achat = await open()
  await achat.untilItHas(cabin)
  const marks = (expected: object) => soon(() => expect(marksIn(achat, cabin)).toMatchObject(expected))
  await marks({'Where are the keys?': true, 'Under the mat?': false})
  const before = Date.now()
  await read(cabin, question)
  await marks({'Where are the keys?': true, 'Under the mat?': true})
  const [seen] = achat.chat.messages(cabin).find(({eventId}) => eventId === question)!.seenBy
  expect(seen!.id).toBe(bob.getUserId())
  expect(Math.abs(seen!.at! - before)).toBeLessThan(60_000)

  phone.network.setOnline(false)
  await achat.chat.sendText(cabin, {body: 'Found them'})
  await marks({'Found them': null})
  await soon(() => expect(achat.chat.room(cabin)).toMatchObject({preview: 'Found them', unsent: 'waits', previewRead: null}))
  phone.network.setOnline(true)
  await marks({'Found them': false})
  await listed(achat, cabin, 'Found them', false)

  const found = achat.chat.messages(cabin).find(({body}) => body === 'Found them')!.eventId!
  await read(cabin, found)
  await marks({'Found them': true})
  await alice.sendEvent(cabin, 'm.room.message' as never, {msgtype: 'm.text', body: '* Found them all', 'm.new_content': {msgtype: 'm.text', body: 'Found them all'}, 'm.relates_to': {rel_type: 'm.replace', event_id: found}} as never)
  await listed(achat, cabin, 'Found them all', true) // what's changed after that was read all the same
  const lamp = await say(cabin, 'And the lamp')
  await listed(achat, cabin, 'And the lamp', false)

  achat.cutOff()
  achat = await open()
  await listed(achat, cabin, 'And the lamp', false)
  await marks({'Found them all': true, 'And the lamp': false})

  const heart = await react(cabin, lamp)
  await marks({'And the lamp': true})
  const reactions = () => achat.chat.messages(cabin).find(({eventId}) => eventId === lamp)!.reactions
  await soon(() => expect(reactions()).toHaveLength(1))
  await bob.redactEvent(cabin, heart)
  await soon(() => expect(reactions()).toEqual([]))
  await marks({'And the lamp': true})
})

it('shows in a group how far each one has read', async () => {
  const {bob, me, homeserver, room, say, read, react, open} = await start()
  const cleo = await device(homeserver, `cleo-of-${me}`, {register: true})
  onTestFinished(() => cleo.stopClient())
  const group = await room('Lake house', [bob, cleo])
  const plan = await say(group, 'Friday at 8')
  const achat = await open()
  await achat.untilItHas(group)
  const [anna, other] = [bob.getUserId()!, cleo.getUserId()!]
  const seen = (faces: Record<string, string[]>) => soon(() => expect(Object.fromEntries(achat.chat.messages(group).filter(({seenBy}) => seenBy.length).map(({body, seenBy}) => [body, seenBy.map(({id}) => id).toSorted()]))).toEqual(faces))
  await soon(() => expect(achat.chat.messages(group).at(-1)?.eventId).toBe(plan))
  await seen({})
  await read(group, plan)
  await seen({'Friday at 8': [anna]})
  await read(group, plan, cleo)
  await seen({'Friday at 8': [anna, other].toSorted()})
  expect(achat.chat.messages(group).at(-1)!.read, 'one mark can’t say it for all').toBeNull()
  await say(group, 'Or at 9')
  const nine = await say(group, 'Nine is fine', cleo)
  await seen({'Friday at 8': [anna]}) // her words say it of Cleo
  await read(group, nine)
  await seen({'Nine is fine': [anna]})
  const settled = await say(group, 'Nine it is')
  await react(group, settled, cleo)
  await seen({'Nine is fine': [anna], 'Nine it is': [other]})
})

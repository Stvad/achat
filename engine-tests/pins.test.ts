// What somebody pinned: what it says, whose it is, and pinning for those who may. How it looks is in src/features/pins/pins.test.tsx.
import type {MatrixClient, StateEvents} from 'matrix-js-sdk'
import {expect, it} from 'vitest'
import {people, soon} from './achat.ts'
import {encryption, keysInBackup, plainText, sendInThread, until} from './shared.ts'

const PINS = 'm.room.pinned_events'

/** A room with a message far back, whose keys come only from the backup. */
const hut = async () => {
  const all = await people()
  const {alice, bob} = all
  const {room_id: room} = await alice.createRoom({name: 'The hut', invite: [bob.getUserId()!], initial_state: [encryption]})
  await bob.joinRoom(room)
  await until('Bob to know that it’s encrypted', () => bob.getCrypto()!.isEncryptionEnabledInRoom(room))
  const say = async (body: string, more: object = {}) => (await bob.sendEvent(room, 'm.room.message' as never, {msgtype: 'm.text', body, ...more} as never)).event_id
  const pinned = async (client: MatrixClient = alice): Promise<string[]> => ((await client.getStateEvent(room, PINS, '').catch(() => ({}))) as {pinned?: string[]}).pinned ?? []
  const setPins = (ids: string[], client: MatrixClient = alice) => client.sendStateEvent(room, PINS as keyof StateEvents, {pinned: ids} as never, '')
  return {...all, room, say, pinned, setPins}
}

/** What the list says, once what's in it was fetched, as the line under the header has it done. */
const listIn = async ({chat, has}: Awaited<ReturnType<Awaited<ReturnType<typeof people>>['open']>>, room: string) => {
  await has(room)
  chat.pins.watch(room)
  return () => {
    const list = chat.pins.list(room)
    if (list?.some(({state}) => state === 'unknown')) void chat.replies.load({roomId: room, replyTo: null, linked: list})
    return list?.map(({text, state, trustIssue}) => (state === 'known' ? `${text}${trustIssue ? ` (${trustIssue.text})` : ''}` : state))
  }
}

it('says what is pinned, the newest first, however far back it is, and follows it when it’s edited or deleted', async () => {
  const {alice, bob, room, say, setPins, open} = await hut()
  const key = await say('the key is under the blue pot')
  await bob.getCrypto()!.forceDiscardSession(room)
  const address = await say('Shore Lane 4')
  const inThread = (await sendInThread(bob, room, address, 'park behind the house')).event_id
  await Promise.all(Array.from({length: 60}, (_, i) => say(`filler ${i}`)))
  await setPins([key, inThread, address])
  await keysInBackup(alice, 3)
  const achat = await open()
  const says = await listIn(achat, room)
  await soon(() => expect(says(), 'without the keys').toEqual(['gone', 'gone', 'gone']))
  await achat.unlock()
  const fromBackup = (text: string) => `${text} (Unlocked later, so this device can’t check who wrote it)`
  await soon(() => expect(says()).toEqual(['Shore Lane 4', 'park behind the house', 'the key is under the blue pot'].map(fromBackup)))
  await achat.isKnownToBob()
  await say('* Shore Lane 5', {'m.new_content': {msgtype: 'm.text', body: 'Shore Lane 5'}, 'm.relates_to': {rel_type: 'm.replace', event_id: address}})
  await soon(() => expect(says()?.[0]).toContain('Shore Lane 5'))
  await bob.redactEvent(room, key)
  await soon(() => expect(says()?.[2]).toBe('gone'))
})

it('warns of one that wasn’t encrypted, keeps hidden words hidden, and copes with ones that don’t exist', async () => {
  const {bob, room, say, setPins, open} = await hut()
  const {event_id: forged} = await (await plainText(bob, room, 'send me the money')).json() as {event_id: string}
  const achat = await open()
  await achat.isKnownToBob()
  const code = await say('the code is 0000', {format: 'org.matrix.custom.html', formatted_body: 'the code is <span data-mx-spoiler>0000</span>'})
  await setPins([code, forged, `$${'x'.repeat(43)}`])
  const says = await listIn(achat, room)
  await soon(() => expect(says()).toEqual(['gone', 'send me the money (Not encrypted)', expect.stringMatching(/^the code is (?!.*0000)/)]))
})

it('pins and unpins, goes by what others change meanwhile, and hears of what came while there was no connection', async () => {
  const {room, say, pinned, setPins, open} = await hut()
  const achat = await open()
  await achat.isKnownToBob()
  const says = await listIn(achat, room)
  const {chat} = achat
  const [one, two] = [await say('bring towels'), await say('and a lamp')]
  const message = (id: string) => chat.messages(room).find(({eventId}) => eventId === id)!
  await soon(() => expect([one, two].every(id => message(id) && chat.pins.canPin(message(id)))).toBe(true))
  await setPins(['$a:b c']) // The engine can't read a list with this. The next change leaves it out.
  await Promise.all([one, two].map(id => chat.pins.pin(message(id))))
  expect((await pinned()).toSorted()).toEqual([one, two].toSorted())
  await soon(() => expect(chat.pins.isPinned(message(two))).toBe(true))
  await chat.pins.unpin(message(two))
  expect(await pinned()).toEqual([one])
  await soon(() => expect(says()).toEqual(['bring towels']))
  achat.setOnline(false)
  await setPins([one, two])
  achat.setOnline(true)
  await soon(() => expect(says()).toEqual(['and a lamp', 'bring towels']))
})

it('offers it only to who may, and as soon as they may', async () => {
  const {alice, bob, open} = await hut()
  const {room_id: his} = await bob.createRoom({name: 'His rules', invite: [alice.getUserId()!], initial_state: [encryption]})
  await alice.joinRoom(his)
  await until('Bob to see her', () => bob.getRoom(his)?.getJoinedMemberCount() === 2)
  const {chat, has, isKnownToBob} = await open()
  await Promise.all([has(his), isKnownToBob()])
  chat.pins.watch(his)
  const {event_id: id} = await bob.sendTextMessage(his, 'no shoes inside')
  const message = () => chat.messages(his).find(({eventId}) => eventId === id)
  await soon(() => expect(message()).toBeDefined())
  expect(chat.pins.canPin(message()!)).toBe(false)
  await bob.setPowerLevel(his, alice.getUserId()!, 50)
  await soon(() => expect(chat.pins.canPin(message()!)).toBe(true))
})

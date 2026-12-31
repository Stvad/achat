// What the real engine says of who came and went, and of what was done to a chat. The words and the line are in src/app/Happened.test.tsx.
import type {MatrixClient} from 'matrix-js-sdk'
import {expect, it, onTestFinished} from 'vitest'
// @ts-expect-error A script without types.
import * as fixture from '../scripts/browser/fixture.mjs'
import {people, soon} from './achat.ts'
import {encryption} from './shared.ts'

const {device} = fixture as {device(homeserver: string, user: string, options: {register: true}): Promise<MatrixClient>}

it('says who came, went and was made to go, what the chat is called, and that it’s encrypted, and none of it is news', async () => {
  const {alice, bob, homeserver, open} = await people()
  const [cem, dora, eve] = await Promise.all(['cem', 'dora', 'eve'].map(name => device(homeserver, `${name}-of-${alice.getUserIdLocalpart()}`, {register: true})))
  onTestFinished(() => [cem, dora, eve].forEach(client => client.stopClient()))
  await Promise.all(([[alice, 'Alice'], [bob, 'Bob'], [cem, 'Cem'], [dora, 'Dora'], [eve, 'Eve']] as const).map(([who, name]) => who.setDisplayName(name)))
  const {room_id: room} = await alice.createRoom({name: 'Garden', invite: [bob, cem, dora, eve].map(who => who.getUserId()!)})
  await bob.joinRoom(room)
  await bob.sendTextMessage(room, 'who brings the spade?')

  const {chat, untilItHas} = await open()
  await untilItHas(room)
  const said = () => chat.happenings(room).map(({kind, person, by, name, after}) =>
    [kind, person.name, ...(by.id === person.id ? [] : [`by ${by.name}`]), ...(name === null ? [] : [name]), `after ${chat.messages(room).find(({id}) => id === after)?.body}`].join(' '))
  await soon(() => expect(said(), 'and nothing of how it was set up').toEqual(['joined Bob after undefined']))

  await cem.joinRoom(room)
  await dora.joinRoom(room)
  await alice.setRoomTopic(room, 'everything about spades')
  await cem.setDisplayName('Cem again')
  await soon(() => expect(said()).toContainEqual(expect.stringContaining('Cem again'))) // The server answers before the room has it, and a ban would come first.
  await cem.sendTextMessage(room, 'I do')
  await alice.setRoomName(room, 'Allotment')
  await alice.kick(room, dora.getUserId()!)
  await alice.ban(room, cem.getUserId()!)
  await alice.sendStateEvent(room, encryption.type as never, encryption.content as never, '')
  const before = [
    'joined Bob after undefined', 'joined Cem again after who brings the spade?', 'joined Dora after who brings the spade?',
    'named Alice Allotment after I do', 'removed Dora by Alice after I do', 'banned Cem again by Alice after I do', 'encrypted Alice after I do',
  ]
  await soon(() => expect(said()).toEqual(before))

  const summary = () => {
    const {name, preview, unread} = chat.room(room)!
    return {name, preview, unread}
  }
  await soon(() => expect(summary()).toEqual({name: 'Allotment', preview: expect.stringContaining('I do'), unread: 0}))
  await eve.joinRoom(room)
  await bob.leave(room)
  await soon(() => expect(said()).toEqual([...before, 'joined Eve after I do', 'left Bob after I do']))
  // The list of rooms can hear of it later than the room. What comes after it on the same connection has arrived with it.
  const {room_id: later} = await alice.createRoom({name: 'After that'})
  await untilItHas(later)
  expect(await chat.reading.firstUnread(room)).toBeNull()
  expect(summary()).toEqual({name: 'Allotment', preview: expect.stringContaining('I do'), unread: 0})

  // Everybody may delete what they did, and is still there afterwards.
  const {event_id: joined} = (await eve.roomState(room)).find(({type, state_key}) => type === 'm.room.member' && state_key === eve.getUserId())!
  await eve.redactEvent(room, joined)
  await soon(() => expect(said().filter(words => /eve/i.test(words))).toEqual([expect.stringMatching(/^unclear /)]))
})

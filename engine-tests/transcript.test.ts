// What leaves the app when somebody calls Claude in a voice message. The homeserver's rules and the Worker read it (scripts/claude-test.mjs sends the same).
// What counts as calling it is in src/features/transcription/spokenName.test.ts.
import type {MatrixClient} from 'matrix-js-sdk'
import {expect, it} from 'vitest'
// @ts-expect-error A script without types.
import * as fixture from '../scripts/browser/fixture.mjs'
import {createCaption} from '../src/features/transcription/spokenName.ts'
import {people, soon} from './achat.ts'
import {untilHeard} from './shared.ts'

const {sendVoice} = fixture as {sendVoice(client: MatrixClient, roomId: string): Promise<{event_id: string}>}

it('becomes a mention in an open room, in a message that’s still a voice message, and stays as it was heard in an encrypted one', async () => {
  const {alice, bob, open, newRoom} = await people()
  await bob.setDisplayName('Claude')
  const {room_id: workshop} = await alice.createRoom({name: 'Workshop', invite: [bob.getUserId()!]})
  await bob.joinRoom(workshop)
  const {id: locked} = await newRoom('Private')
  const {chat, me: {session}, untilItHas} = await open()
  // Or her voice message isn't encrypted for this device.
  await untilHeard(alice, 'Alice’s other app to hear of this device', async () => (await alice.getCrypto()!.getUserDeviceInfo([session.user_id])).get(session.user_id)?.has(session.device_id))

  /** Puts these words on a voice message of hers, and gives what Bob gets, and what achat then shows. */
  const transcribe = async (room: string, heard: string) => {
    await untilItHas(room)
    const {event_id: id} = await sendVoice(alice, room)
    const message = () => chat.messages(room).find(({eventId}) => eventId === id)
    await soon(() => expect(message()?.attachment?.voice).toBeTruthy())
    expect(await chat.changes.addCaption(message()!, await createCaption(chat, room, heard))).toBe(true)
    await soon(() => expect(message()!.caption).not.toBeNull())
    const edit = await soon(() => {
      const found = bob.getRoom(room)!.getLiveTimeline().getEvents().map(event => event.getContent())
        .find(({'m.relates_to': relation}) => relation?.rel_type === 'm.replace' && relation.event_id === id)
      expect(found).toBeDefined()
      return found!
    })
    return {edit, shown: message()!.caption}
  }

  const words = '@Claude, make the dates 2 *times* as bold.'
  const {edit, shown} = await transcribe(workshop, 'Hey Claude, make the dates 2 *times* as bold.')
  expect(shown).toBe(words)
  expect(edit).toMatchObject({msgtype: 'm.audio', body: expect.stringContaining('@Claude, make')})
  expect(edit['m.new_content']).toMatchObject({msgtype: 'm.audio', body: words, 'm.mentions': {user_ids: [bob.getUserId()]}, 'org.matrix.msc3245.voice': {}, filename: 'Voice message.ogg'})
  expect(edit['m.new_content'], 'nobody typed those asterisks').not.toHaveProperty('formatted_body')

  const {edit: secret} = await transcribe(locked, 'Hey Claude, make it blue.')
  expect(secret).toMatchObject({'m.new_content': {body: 'Hey Claude, make it blue.'}})
})

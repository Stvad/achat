// What leaves the app when somebody calls Claude in a voice message. The homeserver's rules and the Worker read it (scripts/claude-test.mjs sends the same).
// What counts as calling it is up to the Worker (worker/claude/called.test.ts).
import type {MatrixClient} from 'matrix-js-sdk'
import {expect, it} from 'vitest'
// @ts-expect-error A script without types.
import * as fixture from '../scripts/browser/fixture.mjs'
import {createTranscriptions, type SentMessage} from '../src/features/transcription/transcriptions.ts'
import type {Transcriber} from '../src/features/transcription/transcriber.ts'
import {people, soon} from './achat.ts'

const {sendVoice} = fixture as {sendVoice(client: MatrixClient, roomId: string): Promise<{event_id: string}>}

it('is on the message as it was heard, in open rooms and encrypted ones, that’s still a voice message, and it can be taken away again', async () => {
  const {alice, bob, open, newRoom} = await people()
  await bob.setDisplayName('Claude')
  const {room_id: workshop} = await alice.createRoom({name: 'Workshop', invite: [bob.getUserId()!]})
  await bob.joinRoom(workshop)
  const {id: locked} = await newRoom('Private')
  const {chat, untilBobKnowsIt, untilHerOtherAppKnowsIt, untilItHas} = await open()
  // Or her voice message isn't encrypted for this device. Bob isn't needed here, but what he waits for on the server is.
  await Promise.all([untilBobKnowsIt(), untilHerOtherAppKnowsIt()])

  /** Puts these words on a voice message of hers, and gives what Bob gets, and what achat then shows. */
  const transcribe = async (room: string, heard: string) => {
    await untilItHas(room)
    const {event_id: id} = await sendVoice(alice, room)
    const message = () => chat.messages(room).find(({eventId}) => eventId === id)
    await soon(() => expect(message()?.attachment?.voice).toBeTruthy())
    const transcriptions = createTranscriptions({chat, transcriber: {run: async () => heard} as unknown as Transcriber, transcripts: {get: async () => null, save: async () => {}}})
    await transcriptions.run(message() as SentMessage)
    expect(transcriptions.of(id).notAdded).toBeNull()
    await soon(() => expect(message()!.caption).not.toBeNull())
    const edit = await soon(() => {
      const found = bob.getRoom(room)!.getLiveTimeline().getEvents().map(event => event.getContent())
        .find(({'m.relates_to': relation}) => relation?.rel_type === 'm.replace' && relation.event_id === id)
      expect(found).toBeDefined()
      return found!
    })
    return {edit, shown: message()!.caption, message}
  }

  const words = 'Hey Claude, make the dates 2 *times* as bold.'
  for (const room of [workshop, locked]) {
    const {edit, shown, message} = await transcribe(room, words)
    expect(shown).toBe(words)
    expect(edit).toMatchObject({msgtype: 'm.audio', 'm.new_content': {msgtype: 'm.audio', body: words, 'org.matrix.msc3245.voice': {}, filename: 'Voice message.ogg'}})
    expect(edit['m.new_content'], 'nobody typed those asterisks').not.toHaveProperty('formatted_body')
    expect(JSON.stringify(edit), 'nobody is mentioned').not.toContain(bob.getUserId()!)
    await chat.changes.setCaption(message()!, null)
    await soon(() => expect(bob.getRoom(room)!.findEventById(message()!.eventId!)?.getContent()).toMatchObject({msgtype: 'm.audio', body: 'Voice message.ogg', 'org.matrix.msc3245.voice': {}}))
    expect(JSON.stringify(bob.getRoom(room)!.findEventById(message()!.eventId!)?.getContent())).not.toContain('Claude')
    await soon(() => expect(message()!.caption).toBeNull())
  }
})

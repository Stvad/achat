// Calling Claude in a voice message. What counts as that is in src/features/transcription/spokenName.test.ts,
// and what the Worker makes of it in worker/claude/spoken.test.ts. This shows what leaves the app.
import assert from 'node:assert/strict'
import {encryption, openRoom, sendVoice, until} from './fixture.mjs'

export {prepare} from './transcription.scenario.mjs'

export const run = async ({page, app, alice, bob, signIn, unlock, step, shot}) => {
  await page.addInitScript(() => {
    localStorage.testModel = 'stored'
    window.testWords = 'Hey Claude, make the dates 2 *times* as bold.'
  })
  await bob.setDisplayName('Claude')
  const [open, locked] = await Promise.all(['Workshop', 'Private'].map(async (name, i) => {
    const {room_id: id} = await alice.createRoom({name, invite: [bob.getUserId()], ...(i && {initial_state: [encryption]})})
    await bob.joinRoom(id)
    return id
  }))
  await page.goto(app)
  await signIn()
  await unlock()

  const addTranscript = async (room, roomId) => {
    await openRoom(page, room)
    const {event_id: id} = await sendVoice(alice, roomId)
    if (roomId === open) await page.getByRole('button', {name: 'No thanks'}).click() // to transcribing by itself, which is asked once
    await page.getByRole('button', {name: 'Add transcript'}).click()
    return until('Bob to get the edit', () => bob.getRoom(roomId).getLiveTimeline().getEvents().map(event => event.getContent())
      .find(({'m.relates_to': relation}) => relation?.rel_type === 'm.replace' && relation.event_id === id))
  }

  const edit = await addTranscript(/Workshop/, open)
  // The homeserver's rules and the Worker read these.
  const words = '@Claude, make the dates 2 *times* as bold.'
  assert.equal(edit.msgtype, 'm.audio')
  assert.match(edit.body, /@Claude, make/)
  const {body, filename, formatted_body: html, 'm.mentions': mentions, ...rest} = edit['m.new_content']
  assert.deepEqual({body, html, mentions}, {body: words, html: undefined, mentions: {user_ids: [bob.getUserId()]}})
  assert.ok(filename && filename !== body && rest.msgtype === 'm.audio' && rest['org.matrix.msc3245.voice'], 'it must still be a voice message')
  await page.getByRole('main').getByText(words).waitFor()
  await shot('named')
  step('calling Claude in a voice message becomes a mention, where it’s in the room')

  await page.getByRole('link', {name: 'Back to rooms'}).click()
  assert.match((await addTranscript(/Private/, locked))['m.new_content'].body, /^Hey Claude, make/)
  step('but not in an encrypted room, which Claude can’t read')
}

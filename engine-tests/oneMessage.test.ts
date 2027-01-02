// One message by its address, also where no list has it: what it says by now, and how sure it is who wrote it. The page about a message's extension goes by that.
import {expect, it} from 'vitest'
import {extensionsIn} from '../shared/extension.ts'
import {people, soon} from './achat.ts'
import {encryption, plainText, sendInThread} from './shared.ts'

const code = (words: string) => `Here it is:\n\n\`\`\`js\n/** @name Cake */\nexport default () => ['${words}']\n// End\n\`\`\``

it('has what the message says by now and how far that can be trusted, and is the same as on the screen once it’s there', async () => {
  const {alice, bob, open} = await people()
  const {room_id: room} = await bob.createRoom({name: 'Workshop', invite: [alice.getUserId()!], initial_state: [encryption]})
  await alice.joinRoom(room)
  const achat = await open()
  await achat.unlock()
  await achat.untilItHas(room)
  await achat.untilBobKnowsIt()
  const {chat} = achat
  const say = async (body: string, more: object = {}) => (await bob.sendEvent(room, 'm.room.message' as never, {msgtype: 'm.text', body, ...more} as never)).event_id
  const first = await say(code('a slice'))
  const reply = (await sendInThread(bob, room, first, code('crumbs'))).event_id
  const changed = await say(code('dough'))
  await say(`* ${code('baked')}`, {'m.new_content': {msgtype: 'm.text', body: code('baked')}, 'm.relates_to': {rel_type: 'm.replace', event_id: changed}})
  const {event_id: forged} = await (await plainText(bob, room, code('forged'))).json() as {event_id: string}
  const gone = await say('never mind')
  await bob.redactEvent(room, gone)

  const look = async (eventId: string) => {
    const {body, edited, trustIssue, senderId, eventId: itsId, roomId} = await chat.oneMessage(room, eventId)
    expect([senderId, itsId, roomId]).toEqual([bob.getUserId(), eventId, room])
    return {code: extensionsIn(body)[0]?.split('\n')[1], edited, warns: trustIssue?.text ?? null}
  }
  const all = async () => Promise.all([first, reply, changed, forged].map(look))
  const expected = [
    {code: 'export default () => [\'a slice\']', edited: false, warns: null}, {code: 'export default () => [\'crumbs\']', edited: false, warns: null},
    {code: 'export default () => [\'baked\']', edited: true, warns: 'Couldn’t check who sent this'}, {code: 'export default () => [\'forged\']', edited: false, warns: 'Not encrypted'},
  ]
  await soon(async () => expect(await all()).toEqual(expected))
  // Whoever has got a message goes on having it until the next answer to a sync says that it's deleted.
  await soon(() => expect(chat.oneMessage(room, gone)).rejects.toThrow())
  await expect(chat.oneMessage(room, '$nothingIsThere')).rejects.toThrow()
  chat.messages(room)
  await soon(() => expect(chat.messages(room).map(({eventId}) => eventId)).toContain(forged))
  expect(await all(), 'where the engine knows who made the edit').toEqual(expected.map(each => (each.edited ? {...each, warns: null} : each)))
})

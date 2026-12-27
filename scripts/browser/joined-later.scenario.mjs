// A thread that began before somebody joined, in a room that shows its history only from then on. The server says
// nothing about such a thread: neither what it's about nor its replies. Those that arrive by themselves show.
import assert from 'node:assert/strict'
import {encryption, receiptsIn, sendInThread, until} from './fixture.mjs'

export const run = async ({page, app, alice, bob, signIn, unlock, step, shot}) => {
  const {room_id: roomId} = await bob.createRoom({name: 'Allotment', initial_state: [encryption, {type: 'm.room.history_visibility', state_key: '', content: {history_visibility: 'joined'}}]})
  const {event_id: root} = await bob.sendTextMessage(roomId, 'who has a spade?')
  await sendInThread(bob, roomId, root, 'I had one')
  await bob.invite(roomId, alice.getUserId())
  await alice.joinRoom(roomId)
  await until('Bob to see Alice', () => bob.getRoom(roomId)?.getJoinedMemberCount() === 2)

  await page.goto(app)
  await signIn()
  await unlock()
  const list = page.getByRole('link', {name: /Allotment/})
  const thread = page.getByRole('region', {name: 'Thread', exact: true})
  const said = async () => (await thread.locator('.message .text').allInnerTexts()).map(text => text.trim())
  const readIn = async () => Object.entries(await receiptsIn(bob, roomId)).find(([, kinds]) => kinds['m.read']?.[alice.getUserId()]?.thread_id === root)?.[0]
  const openThread = () => page.evaluate(to => { location.hash = to }, `#/room/${encodeURIComponent(roomId)}/thread/${encodeURIComponent(root)}`)

  await sendInThread(bob, roomId, root, 'try the shed')
  const {event_id: last} = await sendInThread(bob, roomId, root, 'or the neighbours')
  await list.getByLabel('2 unread').waitFor()
  await openThread()
  await thread.getByText('You can’t see how this thread began').waitFor()
  assert.deepEqual(await said(), ['try the shed', 'or the neighbours'])
  await thread.locator('.message').last().click()
  await until('it to count as read', async () => await readIn() === last)
  await list.getByLabel('2 unread').waitFor({state: 'detached'})
  await shot('cut-off')
  step('a thread that began before somebody joined says so, and counts as read')
}

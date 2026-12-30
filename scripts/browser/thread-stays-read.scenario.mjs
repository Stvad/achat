// Somebody reads a thread and then writes in its room, before the next sync. The engine tells the server that the room was read up to the
// last message of somebody else, which is the thread's last one. When both come together for one message, the server passes on only what
// was read in the room (MSC4102). So achat has to remember by itself that the thread was read.
import assert from 'node:assert/strict'
import {hold, onScreen, plainText, receiptsIn, sendInThread, until} from './fixture.mjs'

export const run = async ({page, app, gate, alice, bob, signIn, unlock, step, shot}) => {
  const {room_id: roomId} = await alice.createRoom({name: 'Workshop', invite: [bob.getUserId()]})
  await bob.joinRoom(roomId)
  const room = page.locator('.conversation')
  const thread = page.getByRole('region', {name: 'Thread', exact: true})
  const line = thread.locator('.unread-line')
  const start = room.locator('.message', {has: page.getByText('how does it work?', {exact: true})}).getByRole('link', {name: /repl(y|ies)/})
  const goTo = (...parts) => page.evaluate(to => { location.hash = to }, `#/room/${parts.map(encodeURIComponent).join('/thread/')}`)
  const readBy = async id => (await receiptsIn(alice, roomId))[id]?.['m.read']?.[alice.getUserId()]
  const isOpen = () => until('the thread to open', async () => await thread.count() && !(await thread.locator('.timeline[data-opening]').count()))

  // Waits when the server answers, so a sync that's under way is held, too.
  gate.meddle = ({path, body}) => /\/sync\?/.test(path) && !body.includes('"conn_id":"encryption"') && {before: () => gate.sync}
  await page.goto(app)
  await signIn()
  await unlock()
  await goTo(roomId)
  const {event_id: rootId} = await (await plainText(alice, roomId, 'how does it work?')).json()
  await sendInThread(bob, roomId, rootId, 'like this')
  const {event_id: lastId} = await sendInThread(bob, roomId, rootId, 'and here is the long story')
  await start.getByText('2 new').waitFor()
  const letGo = hold(gate, 'sync')
  await start.click()
  await thread.getByText('and here is the long story').waitFor()
  await until('it to count as read in the thread', async () => (await readBy(lastId))?.thread_id === rootId)
  await thread.getByRole('button', {name: 'Back to the conversation'}).click()
  await room.getByLabel('Message', {exact: true}).fill('next question')
  await room.getByRole('button', {name: 'Send', exact: true}).click()
  await until('it to count as read in the room', async () => { const read = await readBy(lastId); return read && !read.thread_id })
  await page.goto(`${app}/push/key`)
  letGo()
  gate.meddle = null
  await page.goto(`${app}/#/room/${encodeURIComponent(roomId)}`)
  await start.waitFor()
  const {event_id: asideId} = await (await plainText(bob, roomId, 'something else')).json()
  await until('the next message to count as read', () => readBy(asideId))
  await shot('room')
  assert.equal(await start.getByText(/new/i).count(), 0, 'it was read')
  await start.click()
  await thread.getByText('and here is the long story').waitFor()
  await isOpen()
  await shot('thread')
  assert.equal(await line.count(), 0, 'nothing is new in it')
  step('a thread that was read stays read, also if the server passes on only that the room was')

  const {event_id: moreId} = await sendInThread(bob, roomId, rootId, 'one more thing')
  await thread.getByText('one more thing').waitFor()
  await until('that to count as read', async () => (await readBy(moreId))?.thread_id === rootId)
  await thread.getByRole('button', {name: 'Back to the conversation'}).click()
  await start.getByText('one more thing').waitFor()
  await start.locator('.badge').waitFor({state: 'detached'})
  await sendInThread(bob, roomId, rootId, 'and another')
  await start.getByText('and another').waitFor()
  await start.getByText('1 new').click()
  await onScreen(line)
  assert.ok((await line.boundingBox()).y > (await thread.getByText('one more thing').boundingBox()).y)
  step('and what comes later is new')
}

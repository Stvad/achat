// A reply in a thread whose key comes late. The engine doesn't say that it's in a thread until then.
import assert from 'node:assert/strict'
import {openRoom, receiptsIn, sendInThread, until} from './fixture.mjs'

export const run = async ({page, app, gate, alice, bob, roomId, signIn, unlock, step, shot}) => {
  /** What brings keys: the engine's own sync for them, and the key backup. */
  let keys = null
  const eventsAsked = []
  gate.meddle = ({path, body}) => {
    if (/\/event\//.test(path)) eventsAsked.push(path)
    return (/\/room_keys\/keys/.test(path) || (/\/sync\?/.test(path) && body.includes('"conn_id":"encryption"'))) && {before: () => keys}
  }
  await page.goto(app)
  await signIn()
  await unlock()
  const room = page.locator('.conversation')
  const thread = page.getByRole('region', {name: 'Thread', exact: true})
  const start = room.locator('.message', {has: page.locator('.text', {hasText: 'who brings what?'})}).getByRole('link', {name: /repl(y|ies)/})
  const readBy = async id => (await receiptsIn(alice, roomId))[id]?.['m.read']?.[alice.getUserId()]
  await openRoom(page, /Secret plans/)
  const {event_id: rootId} = await bob.sendTextMessage(roomId, 'who brings what?')
  await until('the first message to count as read', () => readBy(rootId))

  const {promise, resolve: letGo} = Promise.withResolvers()
  keys = promise
  await bob.getCrypto().forceDiscardSession(roomId)
  const {event_id: replyId} = await sendInThread(bob, roomId, rootId, 'I bring the salad')
  await start.getByText('New', {exact: true}).waitFor() // without a number, because it could be a program's step
  assert.equal(await room.getByText('Can’t decrypt this yet').count(), 0)
  await shot('locked')
  // It counts as read only after this, so what would have been read by mistake has been by then.
  const {event_id: asideId} = await bob.sendTextMessage(roomId, 'and who drives?')
  await until('the next message to count as read', () => readBy(asideId))
  assert.equal(await readBy(replyId), undefined)
  step('shows with its thread, not in the room, and isn’t read there')

  keys = null
  letGo()
  await start.getByText('I bring the salad').waitFor()
  await page.reload()
  await start.getByText('I bring the salad').waitFor()
  await start.getByText('1 new').click()
  await thread.getByText('I bring the salad').waitFor()
  await until('it to count as read in the thread', async () => (await readBy(replyId))?.thread_id === rootId)
  await start.locator('.badge').waitFor({state: 'detached'})
  assert.ok(eventsAsked.filter(path => path.endsWith(replyId)).length <= 1, `the server was asked for ${eventsAsked}`)
  step('is still new once its key has come, until somebody opens the thread')
}

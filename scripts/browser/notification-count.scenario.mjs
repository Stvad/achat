// The number of messages in a notification's title and the line about a mention, with real pushes and notifications. The number is right again
// once some were read elsewhere. And one about a thread stays while achat has only just started, and doesn't know yet what's new there.
import assert from 'node:assert/strict'
import {hold, plainText, pretendPush, sendInThread, until} from './fixture.mjs'

/** The usual one shows no notifications. */
export const channel = 'chromium'

export const prepare = async (context, about) => {
  await pretendPush(context, about)
  await context.addInitScript(() => { if (location.protocol !== 'about:') localStorage.setItem('achat.notifications', '{"wanted":true}') })
}

export const failsLate = 'https://github.com/Stvad/achat/issues/877'

export const run = async ({page, context, browserName, app, homeserver, gate, alice, bob, signIn, unlock, step}) => {
  if (browserName !== 'chromium') return step('only where pushes can be made')
  await context.grantPermissions(['notifications'])
  const {room_id: id} = await alice.createRoom({name: 'Lake house', invite: [bob.getUserId()]})
  await bob.joinRoom(id)
  const {event_id: root} = await (await plainText(bob, id, 'who brings the boat?')).json()
  await page.goto(app)
  await signIn()
  await unlock()
  await page.getByRole('link', {name: /Lake house/}).waitFor()
  await until('what notifications need to know of the room', () => page.evaluate(async roomId => {
    const known = await (await (await self.keptForNotifications.open()).match('/rooms'))?.json()
    return known?.[roomId]?.name === 'Lake house' && known[roomId].encrypted === false
  }, id))

  const devtools = await context.newCDPSession(page)
  const registered = new Promise(resolve => devtools.on('ServiceWorker.workerVersionUpdated', ({versions}) => {
    const active = versions.find(({status}) => status === 'activated')
    if (active) resolve(active.registrationId)
  }))
  await devtools.send('ServiceWorker.enable')
  const registrationId = await registered
  const [worker] = context.serviceWorkers()
  // Chromium forgets a notification if it's asked for all of them just while it shows that one.
  await worker.evaluate(() => {
    const show = self.registration.showNotification.bind(self.registration)
    self.shown = 0
    self.registration.showNotification = async (...given) => {
      await show(...given)
      self.shown++
    }
  })
  let expectedToShow = 0
  const untilShown = () => until(`${++expectedToShow} to have been shown`, () => worker.evaluate(count => self.shown >= count, expectedToShow), 30_000) // also once achat has started and heard from the server
  /** By place, whatever is on the screen about this room. */
  const shown = () => worker.evaluate(async roomId => Object.fromEntries((await self.registration.getNotifications()).filter(({data}) => data?.roomId === roomId)
    .map(({title, body, data: {threadId}}) => [threadId ? 'thread' : 'room', [title, body]]).sort()), id)
  const shows = async expected => {
    await untilShown()
    assert.deepEqual(await shown(), expected)
  }
  /** What the homeserver and our gateway would make of it (worker/matrixPush.ts). */
  const push = async (eventId, body, threadId = null, mentions = undefined) => devtools.send('ServiceWorker.deliverPushMessage', {origin: app, registrationId, data: JSON.stringify({
    type: 'message', roomId: id, eventId, unread: 1, threadId, sender: {id: bob.getUserId(), name: 'Bob'}, event: {type: 'm.room.message', content: {msgtype: 'm.text', body, 'm.mentions': mentions}}})})
  const read = (eventId, threadId) => fetch(`${homeserver}/_matrix/client/v3/rooms/${encodeURIComponent(id)}/receipt/m.read/${encodeURIComponent(eventId)}`, {
    method: 'POST', headers: {Authorization: `Bearer ${alice.getAccessToken()}`}, body: JSON.stringify({thread_id: threadId})})

  await page.goto('about:blank')
  await until('achat to be closed', () => worker.evaluate(async () => (await self.clients.matchAll({type: 'window', includeUncontrolled: true})).length === 0))
  const sent = []
  for (const body of ['I do.', 'Or not.', 'Who can?']) {
    const {event_id: eventId} = await (await plainText(bob, id, body)).json()
    sent.push(eventId)
    await push(eventId, body)
    await shows({room: [`Lake house${sent.length > 1 ? ` (${sent.length})` : ''}`, ['I do.', 'Or not.', 'Who can?'].slice(0, sent.length).map((text, i) => (i ? `\u200E \u200E \u200E \u200E ${text}` : `Bob: ${text}`)).join('\n')]})
  }
  let inThread
  for (const body of ['a small one', 'a big one']) {
    const {event_id: eventId} = await sendInThread(bob, id, root, body)
    inThread = eventId
    await push(eventId, body, root)
    await untilShown()
  }
  assert.equal((await shown()).thread?.[0], 'Thread in Lake house (2)')
  step('the title says how many there are, in the room and in a thread')

  assert.equal((await read(sent[1], 'main')).status, 200)
  const goOn = hold(gate, 'lookupsHeld')
  await page.goto(app)
  await shows({room: ['Lake house', 'Bob: Who can?'], thread: ['Thread in Lake house (2)', 'Bob: a small one\n\u200E \u200E \u200E \u200E a big one']})
  step('and only those that are left, once achat hears that some were read elsewhere')

  assert.equal((await read(sent[2], 'main')).status, 200)
  await until('the room’s own to go', async () => !(await shown()).room)
  assert.equal((await shown()).thread?.[0], 'Thread in Lake house (2)')
  step('until none is left. What’s in a thread stays, also while achat doesn’t know of it yet')

  goOn()
  // The engine tells of one after the other, so the number can be too low for a moment.
  await until('achat to have heard of both', async () => (await page.title()).startsWith('(3)') && (await shown()).thread?.[0] === 'Thread in Lake house (2)')
  assert.equal((await read(inThread, root)).status, 200)
  await until('the thread’s to go once it was read elsewhere', async () => !(await shown()).thread, 40_000) // achat looks again after ten seconds at the latest
  step('and goes once it was read on another device')

  // Last, because achat can forget what's new in a thread if it's closed right after starting (issue 638).
  await page.goto('about:blank')
  await until('achat to be closed', () => worker.evaluate(async () => (await self.clients.matchAll({type: 'window', includeUncontrolled: true})).length === 0))
  expectedToShow = await worker.evaluate(() => self.shown) // corrected numbers were shown, too
  await push('$answer', 'You could.', null, {user_ids: [alice.getUserId()]})
  await untilShown()
  assert.deepEqual((await shown()).room, ['Lake house', 'You were mentioned\nBob: You could.'])
  step('it says that this person was mentioned')
}

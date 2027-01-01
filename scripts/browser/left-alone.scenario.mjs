// A chat that's open on a screen while nobody is in front of it: what comes is announced and stays new, until the mouse moves.
import assert from 'node:assert/strict'
import {openRoom, plainText, pretendPush, receiptsIn, until} from './fixture.mjs'

/** The usual one shows no notifications. */
export const channel = 'chromium'

export const prepare = async (context, about) => {
  await pretendPush(context, about)
  await context.addInitScript(() => { if (location.protocol !== 'about:') localStorage.setItem('achat.notifications', '{"wanted":true}') })
}

export const run = async ({page, context, browserName, app, alice, bob, signIn, unlock, step}) => {
  if (browserName !== 'chromium') return step('only where pushes can be made')
  await context.grantPermissions(['notifications'])
  const {room_id: id} = await alice.createRoom({name: 'Lake house', invite: [bob.getUserId()]})
  await bob.joinRoom(id)
  const say = async body => (await (await plainText(bob, id, body)).json()).event_id
  const isRead = async eventId => alice.getUserId() in ((await receiptsIn(bob, id))[eventId]?.['m.read'] ?? {})
  const first = await say('who brings the boat?')
  await page.goto(app)
  await signIn()
  await unlock()
  await openRoom(page, /Lake house/)
  await page.mouse.move(200, 200)
  await page.mouse.move(210, 210)
  await until('the first one to be read', () => isRead(first))

  const devtools = await context.newCDPSession(page)
  const registered = new Promise(resolve => devtools.on('ServiceWorker.workerVersionUpdated', ({versions}) => {
    const active = versions.find(({status}) => status === 'activated')
    if (active) resolve(active.registrationId)
  }))
  await devtools.send('ServiceWorker.enable')
  const registrationId = await registered
  const [worker] = context.serviceWorkers()
  const shown = () => worker.evaluate(async roomId => (await self.registration.getNotifications()).filter(({data}) => data?.roomId === roomId).map(({body}) => body), id)

  // Nobody has touched it for that long.
  await page.evaluate(() => {
    const now = Date.now.bind(Date)
    Date.now = () => now() + 3 * 60_000
  })
  const second = await say('I do')
  await devtools.send('ServiceWorker.deliverPushMessage', {origin: app, registrationId, data: JSON.stringify({
    type: 'message', roomId: id, eventId: second, unread: 1, threadId: null, sender: {id: bob.getUserId(), name: 'Bob'}, event: {type: 'm.room.message', content: {msgtype: 'm.text', body: 'I do'}}})})
  await page.locator('.timeline').getByText('I do', {exact: true}).waitFor()
  await until('a notification', async () => (await shown()).length === 1)
  const third = await say('and the oars')
  await page.locator('.timeline').getByText('and the oars', {exact: true}).waitFor()
  await new Promise(resolve => setTimeout(resolve, 1500)) // eslint-disable-line tests/no-waiting -- longer than it takes to say that something was read
  assert.deepEqual([await isRead(second), await isRead(third), (await shown()).length], [false, false, 1])
  step('what comes while nobody is there is announced and stays new, though achat is visible')

  await page.mouse.move(300, 300)
  await until('them to be read', () => isRead(third))
  await until('the notification to go', async () => (await shown()).length === 0)
  step('and counts as read once the mouse moves')
}

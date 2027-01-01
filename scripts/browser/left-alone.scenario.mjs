// A chat that's open on a computer while nobody is in front of it. What comes is announced there and on the person's phone, and stays new on both,
// until somebody is back.
import assert from 'node:assert/strict'
import {openRoom, plainText, pretendPush, receiptsIn, until} from './fixture.mjs'
import {anotherOwnDevice} from './newcomer.mjs'

/** The usual one shows no notifications. */
export const channel = 'chromium'

export const prepare = async (context, about) => {
  await pretendPush(context, about)
  await context.addInitScript(() => { if (location.protocol !== 'about:') localStorage.setItem('achat.notifications', '{"wanted":true}') })
}

/** Pushes to this device, and the notifications that it shows. */
const notificationsOn = async (page, app, roomId, bob) => {
  const context = page.context()
  await context.grantPermissions(['notifications'], {origin: app})
  const devtools = await context.newCDPSession(page)
  const registered = new Promise(resolve => devtools.on('ServiceWorker.workerVersionUpdated', ({versions}) => {
    const active = versions.find(({status}) => status === 'activated')
    if (active) resolve(active.registrationId)
  }))
  await devtools.send('ServiceWorker.enable')
  const registrationId = await registered
  return {
    push: (eventId, body) => devtools.send('ServiceWorker.deliverPushMessage', {origin: app, registrationId, data: JSON.stringify({
      type: 'message', roomId, eventId, unread: 1, threadId: null, sender: {id: bob.getUserId(), name: 'Bob'}, event: {type: 'm.room.message', content: {msgtype: 'm.text', body}}})}),
    shown: () => context.serviceWorkers()[0].evaluate(async id => (await self.registration.getNotifications()).filter(({data}) => data?.roomId === id).length, roomId),
  }
}

export const run = async world => {
  const {page, browserName, app, alice, bob, signIn, unlock, step} = world
  if (browserName !== 'chromium') return step('only where pushes can be made')
  const {room_id: id} = await alice.createRoom({name: 'Lake house', invite: [bob.getUserId()]})
  await bob.joinRoom(id)
  const say = async body => (await (await plainText(bob, id, body)).json()).event_id
  const isRead = async eventId => alice.getUserId() in ((await receiptsIn(bob, id))[eventId]?.['m.read'] ?? {})
  const first = await say('who brings the boat?')
  await page.goto(app)
  await signIn()
  await unlock()
  await openRoom(page, /Lake house/)
  await until('the first one to be read', () => isRead(first))

  const {page: phone, close} = await anotherOwnDevice(world, context => prepare(context, {browserName}))
  await phone.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', {configurable: true, get: () => 'hidden'})
    document.dispatchEvent(new Event('visibilitychange'))
  })
  const [here, there] = [await notificationsOn(page, app, id, bob), await notificationsOn(phone, app, id, bob)]
  const unreadOn = of => of.getByRole('link', {name: /Lake house/}).getByText('2', {exact: true}).count()

  // Nobody has touched the computer for that long.
  await page.evaluate(() => {
    const now = Date.now.bind(Date)
    Date.now = () => now() + 3 * 60_000
  })
  let last
  for (const body of ['I do', 'and the oars']) {
    last = await say(body)
    await Promise.all([here, there].map(({push}) => push(last, body)))
    await page.locator('.timeline').getByText(body, {exact: true}).waitFor()
  }
  const showing = () => Promise.all([here.shown(), there.shown()])
  await until('a notification on both', async () => (await showing()).join() === '1,1')
  await until('the phone to have heard of both messages', () => unreadOn(phone))
  await new Promise(resolve => setTimeout(resolve, 3000)) // eslint-disable-line tests/no-waiting -- longer than it takes to say that something was read, and to take a notification down for that
  assert.deepEqual([await isRead(last), await showing(), await unreadOn(phone)], [false, [1, 1], 1])
  step('what comes while nobody is there is announced on both devices, and stays new')

  await page.mouse.move(200, 200)
  await page.mouse.move(300, 300)
  await until('them to be read', () => isRead(last))
  await until('both notifications to go', async () => (await showing()).join() === '0,0')
  await until('the phone to have nothing new', async () => !await unreadOn(phone))
  step('and counts as read on both once the mouse moves there')
  await close()
}

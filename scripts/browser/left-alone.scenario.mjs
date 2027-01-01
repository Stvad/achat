// A chat that's open on a computer while nobody is in front of it, or while they're at another window. What comes is announced there and on the person's phone, and stays new on both,
// until somebody is back. Once they are, only what isn't open in front of them is announced.
import assert from 'node:assert/strict'
import {notificationsOn, openRoom, plainText, pretendPush, receiptsIn, until} from './fixture.mjs'
import {anotherOwnDevice} from './newcomer.mjs'

export const browsers = ['chromium']

/** The usual one shows no notifications. */
export const channel = 'chromium'

export const prepare = async (context, about) => {
  await pretendPush(context, about)
  await context.addInitScript(() => { if (location.protocol !== 'about:') localStorage.setItem('achat.notifications', '{"wanted":true}') })
}

export const run = async world => {
  const {page, browserName, app, alice, bob, signIn, unlock, step} = world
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
  const both = await Promise.all([page, phone].map(one => notificationsOn(one, app)))
  const unreadOn = of => of.getByRole('link', {name: /Lake house/}).getByText('2', {exact: true}).count()

  // Nobody has touched the computer for that long. Its service worker has the same clock, or the page would take the question whether somebody is there for an old one.
  const passTime = () => {
    const now = Date.now.bind(Date)
    Date.now = () => now() + 3 * 60_000
  }
  await Promise.all([page.evaluate(passTime), both[0].worker.evaluate(passTime)])
  let last
  const come = async bodies => {
    for (const body of bodies) {
      last = await say(body)
      await Promise.all(both.map(({push}) => push({roomId: id, eventId: last, sender: {id: bob.getUserId(), name: 'Bob'}, event: {type: 'm.room.message', content: {msgtype: 'm.text', body}}})))
      await page.locator('.timeline').getByText(body, {exact: true}).waitFor()
    }
  }
  await come(['I do', 'and the oars'])
  const showing = () => Promise.all(both.map(async ({now}) => (await now()).filter(({roomId}) => roomId === id).length))
  const areNew = async () => {
    await until('a notification on both', async () => (await showing()).join() === '1,1')
    await until('the phone to have heard of both messages', () => unreadOn(phone))
    await new Promise(resolve => setTimeout(resolve, 3000)) // eslint-disable-line tests/no-waiting -- longer than it takes to say that something was read, and to take a notification down for that
    assert.deepEqual([await isRead(last), await showing(), await unreadOn(phone)], [false, [1, 1], 1])
  }
  await areNew()
  step('what comes while nobody is there is announced on both devices, and stays new')

  await page.mouse.move(200, 200)
  await page.mouse.move(300, 300)
  const areRead = async () => {
    await until('them to be read', () => isRead(last))
    await until('both notifications to go', async () => (await showing()).join() === '0,0')
    await until('the phone to have nothing new', async () => !await unreadOn(phone))
  }
  await areRead()
  step('and counts as read on both once the mouse moves there')

  // The browsers of these tests give every window the focus.
  const giveFocus = isHere => page.evaluate(is => {
    document.hasFocus = () => is
    dispatchEvent(new Event(is ? 'focus' : 'blur'))
  }, isHere)
  await giveFocus(false)
  await come(['who drives?', 'not me'])
  await page.mouse.move(200, 200)
  await page.mouse.move(300, 300)
  await areNew()
  await giveFocus(true)
  await areRead()
  step('the same at once while they’re at another window, until they turn back, also with the mouse over achat')

  const [computer] = both
  const move = async () => {
    await page.mouse.move(200, 200)
    await page.mouse.move(300, 300)
  }
  const shownBefore = await computer.count()
  await move()
  await come(['see you there'])
  await areRead()
  assert.equal(await computer.count(), shownBefore)
  await page.evaluate(() => { location.hash = '#/' })
  await page.locator('.timeline').waitFor({state: 'detached'})
  await move()
  last = await say('bring a towel')
  const shownSoFar = await computer.count()
  await computer.push({roomId: id, eventId: last, sender: {id: bob.getUserId(), name: 'Bob'}, event: {type: 'm.room.message', content: {msgtype: 'm.text', body: 'bring a towel'}}})
  await computer.untilShown(shownSoFar + 1)
  assert.equal(await computer.hadSound(shownSoFar), true)
  await until('a notification while achat is used', async () => (await computer.now()).some(({roomId}) => roomId === id))
  console.log('SOUNDS', shownSoFar, await computer.worker.evaluate(() => JSON.stringify(self.withSound)), JSON.stringify((await computer.now()).map(({silent}) => silent)))
  assert.equal(await isRead(last), false)
  await openRoom(page, /Lake house/)
  await areRead()
  step('while somebody uses achat, the open chat makes no notification. Another one does, until it’s opened')
  await close()
}

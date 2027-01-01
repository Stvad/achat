// Where “Reply” in a notification leads: to the text box of the room or thread that the message is in. And where the address leads
// that the system itself opens on iPhones and iPads.
import assert from 'node:assert/strict'
import {plainText, sendInThread, until} from './fixture.mjs'

export const everyFewHours = 'what’s written for a thread doesn’t get into the room (RoomView.test.tsx), and what a tap does (notification-tap.test.mjs) have fast tests'

export const run = async ({page, context, browserName, app, alice, bob, signIn, step, shot}) => {
  const {room_id: id} = await alice.createRoom({name: 'Lake house', invite: [bob.getUserId()]})
  await bob.joinRoom(id)
  const {event_id: root} = await (await plainText(bob, id, 'who brings the boat?')).json()
  const {event_id: answer} = await sendInThread(bob, id, root, 'I do')
  await page.goto(app)
  await signIn()
  await page.getByRole('link', {name: /Lake house/}).waitFor()

  const room = page.locator('.conversation')
  const thread = page.getByRole('region', {name: 'Thread', exact: true})
  const inRoom = room.getByLabel('Message', {exact: true})
  const inThread = thread.getByLabel('Reply in the thread', {exact: true})
  const hasCursor = box => until('the cursor in the text box', () => box.evaluateAll(([found]) => !!found && found === document.activeElement))
  const address = (...parts) => `#/room/${[id, ...parts].map(encodeURIComponent).join('/')}`
  /** Not at once: achat first has to look where the message is. */
  const isAt = async (...parts) => {
    const wanted = address(...parts)
    await page.waitForFunction(there => location.hash === there, wanted).catch(async () => assert.equal(await page.evaluate(() => location.hash), wanted, 'the one that led here is gone'))
  }
  /** As the service worker opens it while achat is closed. */
  const start = async (...parts) => {
    await page.goto('about:blank')
    await page.goto(`${app}/${address(...parts)}`)
  }

  await start('write')
  await hasCursor(inRoom)
  await isAt()
  await page.keyboard.type('Me too')
  await shot('room')
  await inRoom.press('Enter')
  step('“Reply” starts achat in the room, ready for typing')

  for (const [parts, how] of [[['write', answer], 'without knowing it'], [['thread', root, 'write'], 'that it knows']]) {
    for (const [width, height] of [[1280, 800], [390, 844]]) {
      await page.setViewportSize({width, height})
      await start(...parts)
      await hasCursor(inThread)
      await isAt('thread', root)
    }
    step(`and in the thread ${how}, also with the room beside it`)
  }
  await thread.locator('.message', {hasText: 'I do'}).waitFor()
  await shot('thread')

  // On an iPhone or iPad, the system itself sends the open window to the notification's address.
  await page.evaluate(() => { window.isSame = true })
  const goTo = (...parts) => page.goto(`${app}/${address(...parts)}`)
  await goTo('arrived', root)
  await thread.waitFor({state: 'detached'})
  await isAt()
  await goTo('arrived', answer)
  await thread.getByText('I do').waitFor()
  await isAt('thread', root)
  await inThread.fill('half a sen')
  await room.locator('.timeline').evaluate(one => { one.isSame = true })
  await goTo('thread', root, 'arrived', answer)
  await until('the thread itself', () => page.evaluate(at => location.hash === at, address('thread', root)))
  assert.equal(await inThread.inputValue(), 'half a sen')
  await inThread.fill('')
  assert.equal(await room.locator('.timeline').evaluate(one => one.isSame), true, 'the room beside it would lose its place')
  assert.equal(await page.evaluate(() => window.isSame), true, 'achat would start anew')
  step('an address that the system opens leads there in the open app, without starting it anew, also to the thread that’s open')

  if (browserName !== 'chromium') return
  await page.evaluate(async () => { await navigator.serviceWorker.ready })
  const [worker] = context.serviceWorkers()
  const tap = (action, data) => worker.evaluate(async given => {
    let done
    self.dispatchEvent(Object.assign(new Event('notificationclick'), {action: given.action, notification: {close: () => {}, data: given.data}, waitUntil: promise => { done = promise }}))
    await done.catch(() => {}) // only a real tap may bring the window to the front
  }, {action, data: {roomId: id, ...data}})
  await worker.evaluate(async () => (await self.keptForNotifications.make()).put('/show', Response.json({show: 'message'}))) // as with notifications on
  await tap('reply', {threadId: null, arrived: root})
  await hasCursor(inRoom)
  await isAt()
  await inRoom.fill('half a sen')
  await tap('reply', {threadId: root, arrived: answer})
  await hasCursor(inThread)
  await isAt('thread', root)
  await thread.getByRole('button', {name: 'Photos, files and more'}).click()
  await page.getByRole('dialog').waitFor()
  const steps = await page.evaluate(() => history.length)
  await tap('reply', {threadId: root, arrived: answer})
  await hasCursor(inThread)
  assert.deepEqual([await page.getByRole('dialog').count(), await page.evaluate(() => history.length)], [0, steps], 'a sheet would lie over the text box')
  await tap('reply', {threadId: null, arrived: root})
  await hasCursor(inRoom)
  assert.equal(await inRoom.inputValue(), 'half a sen')
  step('while achat is open it leads there too, and what was being written stays')

  const isWriting = () => page.evaluate(() => document.activeElement?.matches('textarea'))
  await inRoom.evaluate(box => box.blur())
  await tap('', {threadId: root, arrived: answer})
  await inThread.waitFor()
  assert.equal(await isWriting(), false, 'or a phone would show its keyboard')
  await tap('', {threadId: undefined, arrived: root})
  await inRoom.waitFor()
  await isAt()
  assert.equal(await isWriting(), false)
  step('a tap on the notification itself doesn’t ask for the keyboard')

  const noted = await worker.evaluate(async () => (await (await self.keptForNotifications.open()).match('/taps')).json())
  assert.deepEqual(noted.map(({up}) => up), noted.map(() => true))
  assert.deepEqual(noted.map(({pages}) => pages.map(({drawn, elsewhere, there, mayBeOld}) => [typeof drawn, elsewhere, typeof there, mayBeOld])), noted.map(() => [['number', undefined, 'number', undefined]]), 'the page itself says that it’s on the screen, in the right place')
  assert.ok(noted.length >= 6 && !JSON.stringify(noted).includes(id), 'each tap is noted, without where it led')
  step('what each tap led to is noted on the device')

  await page.evaluate(() => { location.hash = '#/' })
  await room.waitFor({state: 'detached'})
  await worker.evaluate(() => {
    const send = self.Client.prototype.postMessage
    self.Client.prototype.postMessage = function (message, ...more) {
      if (!message.openRoom) return send.call(this, message, ...more)
      self.Client.prototype.postMessage = send
    }
  })
  await tap('', {threadId: root, arrived: answer})
  await isAt('thread', root)
  const {pages: [{elsewhere, there}]} = await worker.evaluate(async () => (await (await (await self.keptForNotifications.open()).match('/taps')).json()).at(-1))
  assert.deepEqual([typeof elsewhere, typeof there], ['number', 'number'])
  step('a page that hasn’t heard where a tap leads goes there once it’s on the screen')

  // A real tap would have it opened by the browser. The note about that is all that the new window goes by.
  await worker.evaluate(async () => (await self.keptForNotifications.make()).put('/taps', Response.json([{at: Date.now(), tried: [{did: 'open'}]}])))
  const opened = await context.newPage()
  await opened.goto(`${app}/${address('arrived', answer)}`)
  await opened.getByRole('region', {name: 'Thread', exact: true}).getByText('I do').waitFor()
  await page.getByText('achat moved to another tab').waitFor()
  step('a window that a tap opened takes over from the one before without asking')
}

// Where a tap on a notification leads, and “Reply” in it: to the text box of the room or thread that the message is in. Here with a browser's own windows
// and focus. Each state that achat can be in when the tap comes is in src/app/tapped.test.tsx, and what a browser can get wrong in scripts/notification-tap.test.mjs.
import assert from 'node:assert/strict'
import {eventsIn, plainText, press, sendInThread, until} from './fixture.mjs'

export const everyFewHours = 'where a tap leads, and that a thread’s text doesn’t get into the room, has fast tests (tapped.test.tsx)'

export const run = async ({page, context, browserName, app, gate, alice, bob, roomId, signIn, step, shot}) => {
  const {room_id: id} = await alice.createRoom({name: 'Lake house', invite: [bob.getUserId()]})
  await bob.joinRoom(id)
  const {event_id: root} = await (await plainText(bob, id, 'who brings the boat?')).json()
  const {event_id: answer} = await sendInThread(bob, id, root, 'I do')
  await page.goto(app)
  await signIn()
  await page.getByRole('link', {name: /Lake house/}).waitFor()
  /** In Chromium the service worker leads there. WebKit lets no test reach it, so there it's the address that it would open. */
  const isReal = browserName === 'chromium'
  if (isReal) await page.evaluate(async () => { await navigator.serviceWorker.ready })
  const [worker] = context.serviceWorkers()
  if (isReal) await worker.evaluate(async () => (await self.keptForNotifications.make()).put('/show', Response.json({show: 'message'}))) // as with notifications on
  /** Without `isClosed` until all is over that the tap started. */
  const tap = (action, data, isClosed = false) => worker.evaluate(async given => {
    let done
    self.dispatchEvent(Object.assign(new Event('notificationclick'), {action: given.action, notification: {close: () => {}, data: given.data}, waitUntil: promise => { done = promise.catch(() => {}) }})) // only a real tap may bring the window to the front
    if (!given.isClosed) await done
  }, {action, data: {roomId: id, ...data}, isClosed})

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
  /** “Reply” while achat is closed. */
  const replyTo = async (data, ...parts) => {
    await page.goto('about:blank')
    if (!isReal) return page.goto(`${app}/${address(...parts)}`)
    // A test can't make a real tap, and only that may open a window.
    await worker.evaluate(() => {
      self.opened = null
      self.clients.openWindow = async address => { self.opened = address }
    })
    await tap('reply', data, true)
    await page.goto(app + await until('achat to be opened', () => worker.evaluate(() => self.opened)))
  }
  /** What Bob's app has of it: as an answer, in the thread or for everybody. */
  const arrivesIn = async (body, answered, threadId) => {
    const event = await until(`“${body}” to get to Bob`, () => eventsIn(bob, id).find(event => event.getContent().body === body))
    const {event_id: thread, 'm.in_reply_to': to} = event.getWireContent()['m.relates_to'] ?? {}
    assert.deepEqual([to?.event_id, thread], [answered, threadId])
  }

  const isAnswer = (where, words) => until('the line that says what’s being answered', async () => (await where.locator('.composer .mode').allTextContents()).join().includes(words))
  await replyTo({threadId: null, arrived: root}, 'answer', root)
  await hasCursor(inRoom)
  await isAt()
  await page.keyboard.type('Me too')
  await isAnswer(room, 'who brings the boat?') // what was typed until then goes along
  await shot('room')
  await press(room.getByRole('button', {name: 'Send', exact: true}))
  await arrivesIn('Me too', root, undefined)
  step('“Reply” starts achat in the room, ready for typing an answer to that message')

  await page.setViewportSize({width: 1280, height: 800})
  // If the server takes more than three seconds to say where the message is, achat opens the room, and on purpose without the cursor (tapped.test.tsx).
  gate.isInTime = path => decodeURIComponent(path).endsWith(`/event/${answer}`)
  await replyTo({arrived: answer}, 'write', answer)
  await hasCursor(inThread)
  await isAt('thread', root)
  await page.keyboard.type('And the oars')
  await isAnswer(thread, 'I do')
  await press(thread.getByRole('button', {name: 'Send', exact: true}))
  await arrivesIn('And the oars', answer, root)
  await thread.locator('.message', {hasText: 'I do'}).first().waitFor() // the answer quotes it
  await shot('thread')
  await page.setViewportSize({width: 390, height: 844})
  // With space beside the room the thread would stay there, and WebKit tells achat of the new width only with the next frame.
  await page.locator('.room[data-beside]').waitFor({state: 'detached'})
  step('and in the thread without knowing it, also with the room beside it')

  // On an iPhone or iPad, the system itself sends the open window to the notification's address.
  await page.evaluate(() => { window.isSame = true })
  const goTo = (...parts) => page.goto(`${app}/${address(...parts)}`)
  await goTo('arrived', root)
  await thread.waitFor({state: 'detached'})
  await isAt()
  await goTo('arrived', answer)
  await thread.getByText('I do').first().waitFor()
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

  if (!isReal) return
  const notes = () => worker.evaluate(async () => (await (await self.keptForNotifications.open()).match('/taps')).json())
  // Those so far found achat closed. A page that's still starting can't answer yet, so what they note depends on how fast it is.
  const whileClosed = (await notes()).length
  // In another chat.
  await page.evaluate(other => { location.hash = `#/room/${encodeURIComponent(other)}` }, roomId)
  await page.getByRole('main').getByText('Secret plans').first().waitFor()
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
  await isAnswer(room, 'who brings the boat?')
  assert.equal(await inRoom.inputValue(), 'half a sen')
  step('while achat is open it leads there too, and what was being written stays, for the answer')

  await tap('reply', {threadId: null, arrived: '$not-here-yet'})
  await hasCursor(inRoom)
  const waits = room.locator('.answers-later')
  await waits.getByText('The message you’re answering isn’t here yet').waitFor()
  await shot('not-here-yet')
  assert.deepEqual([await inRoom.inputValue(), await room.locator('.composer .mode').count()], ['half a sen', 0], 'it’s an answer to no other message')
  await press(waits.getByRole('button', {name: 'Cancel'}))
  await waits.waitFor({state: 'detached'})
  assert.equal(await inRoom.inputValue(), 'half a sen')
  step('and says so if the message to answer isn’t here')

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

  const noted = (await notes()).slice(whileClosed)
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
  const {pages: [{elsewhere, there}]} = (await notes()).at(-1)
  assert.deepEqual([typeof elsewhere, typeof there], ['number', 'number'])
  step('a page that hasn’t heard where a tap leads goes there once it’s on the screen')

  // A real tap would have it opened by the browser. The note about that is all that the new window goes by.
  await worker.evaluate(async () => (await self.keptForNotifications.make()).put('/taps', Response.json([{at: Date.now(), tried: [{did: 'open'}]}])))
  const opened = await context.newPage()
  await opened.goto(`${app}/${address('thread', root)}`) // the thread is known, or it would open the room if the server took more than three seconds to name it
  await opened.getByRole('region', {name: 'Thread', exact: true}).getByText('I do').first().waitFor()
  await page.getByText('achat moved to another tab').waitFor()
  step('a window that a tap opened takes over from the one before without asking')
}

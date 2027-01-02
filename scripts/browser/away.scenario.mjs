// Being away from a conversation and coming back: nothing is lost, and nothing moves. And one tab at a time has the login.
import assert from 'node:assert/strict'
import {assertStill, goOffline, goOnline, inConversation, inTens, openRoom, plainText, rowsInSight, until} from './fixture.mjs'

export const run = async ({app, gate, context, page, alice, bob, roomId, signIn, unlock, step}) => {
  // Long enough for three pages of history: 20 from the first sync, then 40 at a time.
  const {room_id: longRoom} = await alice.createRoom({name: 'Long read'})
  await inTens(90, i => plainText(alice, longRoom, `line ${i}`))

  await page.goto(app)
  await signIn()
  await unlock()
  await openRoom(page, /Secret plans/)
  await inConversation(page, 'written before achat existed').waitFor()

  // A page of history with nothing to show must not stop the loading: a page is 40, so rename the room 45 times.
  await inTens(44, i => alice.setRoomName(roomId, `Name ${i + 1}`))
  await alice.setRoomName(roomId, 'Secret plans')
  /** Every fifth is encrypted. They cost GitHub's machines the most. */
  const say = (body, i) => (i % 5 ? plainText(bob, roomId, body) : bob.sendTextMessage(roomId, body))
  // Then miss more messages than one sync returns, which is 20.
  await page.getByRole('link', {name: 'Back to rooms'}).click()
  await goOffline(context, gate)
  await inTens(29, i => say(`missed ${i + 1}.`, i))
  await bob.sendTextMessage(roomId, 'missed 30.')
  await goOnline(context, gate)
  await page.getByRole('link', {name: /Secret plans.*missed 30\./s}).click()
  const timeline = page.locator('.timeline')
  await timeline.getByText('missed 30.', {exact: true}).waitFor()
  await until('the whole history', async () => {
    await timeline.evaluate(element => { element.scrollTop = 0 })
    return page.getByText('Start of the conversation').isVisible()
  })
  const wanted = ['written before achat existed', ...Array.from({length: 30}, (_, i) => `missed ${i + 1}.`)]
  let missing
  await until('every message', async () => {
    const seen = await page.locator('.message .text').allInnerTexts()
    missing = wanted.filter(text => !seen.includes(text))
    return missing.length === 0
  }, 3000).catch(() => assert.deepEqual(missing, [], 'no message may vanish after a gap'))
  // The same again without leaving the room, which had already reached its start.
  await goOffline(context, gate)
  await inTens(24, i => say(`missed ${i + 31}.`, i))
  await bob.sendTextMessage(roomId, 'missed 55.')
  await goOnline(context, gate)
  await timeline.getByText('missed 55.', {exact: true}).waitFor()
  await until('the second gap to fill', async () => {
    await timeline.evaluate(element => { element.scrollTop = 0 })
    const seen = await timeline.locator('.text').allInnerTexts()
    return Array.from({length: 55}, (_, i) => `missed ${i + 1}.`).every(text => seen.includes(text))
  })
  step('nothing is lost after being offline, and all history loads')

  const reading = timeline.getByText('missed 20.', {exact: true})
  await reading.evaluate(element => element.scrollIntoView({block: 'center'}))
  const before = await rowsInSight(timeline)
  await bob.sendTextMessage(roomId, 'arrives while reading')
  await timeline.getByText('arrives while reading').waitFor({state: 'attached'})
  assertStill(before, await rowsInSight(timeline), 'when a message came')
  step('a new message doesn’t move what you’re reading')

  const second = await context.newPage()
  await second.goto(app)
  await second.getByRole('button', {name: 'Use it here'}).click()
  await second.getByRole('link', {name: /Secret plans/}).waitFor()
  await page.getByText('achat moved to another tab').waitFor()
  await second.close()
  await page.getByRole('button', {name: 'Check again'}).click()
  await inConversation(page, 'arrives while reading').waitFor()
  step('only one tab runs at a time')

  // Hold back a page of history, so there's a moment to measure before it lands above.
  const letThrough = gate.holdSecondPage()
  await page.getByRole('link', {name: 'Back to rooms'}).click()
  await page.getByRole('link', {name: /Long read/}).click()
  await until('a second page to be asked for', async () => {
    await timeline.evaluate(element => { element.scrollTop = 0 })
    return gate.pagesAsked > 1
  })
  const settled = () => page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))))
  await until('the first page to be drawn, so that there is something to scroll', () => timeline.evaluate(e => {
    e.scrollTop = 0 // again, because with nothing drawn yet the app rightly follows the bottom
    return e.scrollHeight - e.clientHeight - e.scrollTop > 100
  }))
  await settled()
  const top = await page.locator('.message').first().elementHandle()
  const count = await page.locator('.message').count()
  const topBefore = (await top.boundingBox()).y
  letThrough()
  await until('older messages above', async () => (await page.locator('.message').count()) > count)
  await settled()
  assert.ok(Math.abs((await top.boundingBox()).y - topBefore) < 2, 'older messages must not push the text away')
  step('older messages load without moving what you’re reading')
}

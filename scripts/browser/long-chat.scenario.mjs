// A conversation with more messages loaded than are drawn.
import assert from 'node:assert/strict'
import {inTens, onScreen, openRoom, plainText, until} from './fixture.mjs'

export const everyFewHours = 'slow or odd at worst: nothing gets lost'

/** More than it draws at first (`AT_FIRST` in drawnPart.ts). */
const LINES = 100

export const run = async ({page, app, context, browserName, homeserver, alice, bob, signIn, unlock, step, shot}) => {
  const {room_id: roomId} = await alice.createRoom({name: 'Long room', invite: [bob.getUserId()]})
  await bob.joinRoom(roomId)
  await inTens(LINES - 1, i => plainText(bob, roomId, `line ${i}.`))
  const {event_id: lastRead} = await (await plainText(bob, roomId, `line ${LINES - 1}.`)).json()
  await fetch(`${homeserver}/_matrix/client/v3/rooms/${roomId}/receipt/m.read.private/${lastRead}`, {
    method: 'POST', headers: {Authorization: `Bearer ${alice.getAccessToken()}`}, body: '{}',
  })
  await page.goto(app)
  await signIn()
  await unlock()

  const timeline = page.locator('.timeline')
  const line = n => page.locator('.message .text', {hasText: new RegExp(`^line ${n}\\.$`)})
  const drawn = () => page.locator('.message').count()
  const undrawn = page.locator('[data-undrawn]')
  /** What has just been drawn stays among the others for a moment, where nobody sees it (`useDeferredValue` in Timeline.tsx). */
  const eachOnce = () => until('each to be there once', async () => {
    const lines = await page.locator('.message, [data-undrawn]').evaluateAll(all => all.map(each => /line \d+\./.exec(each.textContent)?.[0]))
    return lines.length === LINES && new Set(lines).size === LINES
  })
  const open = async () => {
    await openRoom(page, /Long room/)
    await until('it to open at the end', async () => !(await page.locator('.timeline[data-opening]').count()) && await line(LINES - 1).count())
    await onScreen(line(LINES - 1))
  }
  await open()
  await until('all of them', async () => {
    await timeline.evaluate(element => { element.scrollTop = 0 })
    return await drawn() === LINES
  }, 20_000)
  await page.getByRole('link', {name: 'Back to rooms'}).click()
  await open()
  await until('the text of the others', () => undrawn.count())
  const before = await drawn()
  assert.ok(before < LINES - 20, `drew ${before}`)
  await eachOnce()
  step('opened again, it draws only the newest')

  if (browserName === 'chromium') { // Playwright's own `ariaSnapshot` doesn't know this way of hiding.
    const {nodes} = await (await context.newCDPSession(page)).send('Accessibility.getFullAXTree')
    const readOut = nodes.filter(({ignored}) => !ignored).map(({name}) => name?.value ?? '')
    assert.ok(readOut.some(text => text.includes(`line ${LINES - 1}.`)))
    assert.ok(!readOut.some(text => text.includes('line 3.')), 'a screen reader must not read a message that can’t be answered')
  }
  const height = await timeline.evaluate(element => [...element.querySelectorAll('[data-undrawn]')].reduce((sum, each) => sum + each.getBoundingClientRect().height, 0))
  assert.equal(height, 0)
  const reading = await timeline.evaluate(element => {
    element.scrollTop = 0
    const first = element.querySelector('.message .text')
    return {words: first.textContent, y: first.getBoundingClientRect().y}
  })
  await until('more to be drawn', async () => await drawn() > before)
  const now = (await timeline.getByText(reading.words, {exact: true}).boundingBox()).y
  assert.ok(Math.abs(now - reading.y) < 3, `what was being read must be where it was, not at ${now} instead of ${reading.y}`)
  step('further up it draws more, and what you’re reading stays where it is')

  await page.getByRole('link', {name: 'Back to rooms'}).click()
  await open()
  await until('the text of the others', () => undrawn.count())
  await page.setViewportSize({width: 1400, height: 844})
  await page.getByRole('heading', {name: 'Long room'}).getByRole('link').click()
  await page.getByRole('region', {name: 'About'}).waitFor()
  const beside = page.url()
  assert.equal(await line(3).count(), 0, 'or there’s nothing to find')
  await page.evaluate(() => { location.hash += ':~:text=line%203.' })
  await onScreen(line(3))
  await shot('found')
  assert.equal(await line(3).count(), 1)
  await eachOnce()
  assert.equal(page.url(), beside, 'what’s open beside the room must stay')
  step('the browser’s own search finds what isn’t drawn, and goes there')
}

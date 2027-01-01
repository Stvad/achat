// A conversation with more messages loaded than are drawn.
import assert from 'node:assert/strict'
import {onScreen, openRoom, plainText, until} from './fixture.mjs'

export const everyFewHours = 'slow or odd at worst: nothing gets lost'

export const run = async ({page, app, context, browserName, homeserver, alice, bob, signIn, unlock, step, shot}) => {
  const {room_id: roomId} = await alice.createRoom({name: 'Long room', invite: [bob.getUserId()]})
  await bob.joinRoom(roomId)
  let last
  for (let sent = 0; sent < 170; sent++) last = await plainText(bob, roomId, `line ${sent}.`)
  const {event_id: lastRead} = await last.json()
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
    return lines.length === 170 && new Set(lines).size === 170
  })
  const open = async () => {
    await openRoom(page, /Long room/)
    await until('it to open at the end', async () => !(await page.locator('.timeline[data-opening]').count()) && await line(169).count())
    await onScreen(line(169))
  }
  const scrollUpTo = n => until(`line ${n}`, async () => {
    await timeline.evaluate(element => { element.scrollTop = 0 })
    return line(n).count()
  }, 20_000)
  await open()
  await scrollUpTo(0)
  await page.getByRole('link', {name: 'Back to rooms'}).click()
  await open()
  await until('the text of the others', () => undrawn.count())
  assert.ok(await drawn() < 100, `drew ${await drawn()}`)
  await eachOnce()
  step('opened again, it draws only the newest')

  if (browserName === 'chromium') { // Playwright's own `ariaSnapshot` doesn't know this way of hiding.
    const {nodes} = await (await context.newCDPSession(page)).send('Accessibility.getFullAXTree')
    const readOut = nodes.filter(({ignored}) => !ignored).map(({name}) => name?.value ?? '')
    assert.ok(readOut.some(text => text.includes('line 169.')))
    assert.ok(!readOut.some(text => text.includes('line 3.')), 'a screen reader must not read a message that can’t be answered')
  }
  const height = await timeline.evaluate(element => [...element.querySelectorAll('[data-undrawn]')].reduce((sum, each) => sum + each.getBoundingClientRect().height, 0))
  assert.equal(height, 0)
  const first = 170 - await drawn()
  const reading = line(first)
  const before = await timeline.evaluate(element => {
    element.scrollTop = 0
    return element.querySelector('.message .text').getBoundingClientRect().y
  })
  await until('more to be drawn', async () => 170 - await drawn() < first)
  assert.ok(Math.abs((await reading.boundingBox()).y - before) < 3, `what was being read must be where it was, not at ${(await reading.boundingBox()).y} instead of ${before}`)
  step('further up it draws more, and what you’re reading stays where it is')

  await page.setViewportSize({width: 1400, height: 844})
  await page.getByRole('heading', {name: 'Long room'}).getByRole('link').click()
  await page.getByRole('region', {name: 'About'}).waitFor()
  const beside = page.url()
  await page.evaluate(() => { location.hash += ':~:text=line%203.' })
  await onScreen(line(3))
  await shot('found')
  assert.equal(await line(3).count(), 1)
  await eachOnce()
  assert.equal(page.url(), beside, 'what’s open beside the room must stay')
  step('the browser’s own search finds what isn’t drawn, and goes there')
}

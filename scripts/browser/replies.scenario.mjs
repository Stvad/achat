// Answering a message from its menu and with fingers, and that long names, long words and warnings have room on a phone. What's sent, and what a quote says, is in
// engine-tests/replies.test.ts. The way from a quote to its original and back is in older-place.
import assert from 'node:assert/strict'
import {menuOf, openRoom, plainText, press, pressLong, until} from './fixture.mjs'

export const everyFewHours = 'what’s sent and its warnings have fast tests (src/chat/replies.test.ts, quoteButton.test.tsx)'

const swipe = async (page, context, bubble) => {
  const {x, y, width, height} = await bubble.boundingBox()
  const [from, middle] = [Math.max(x + 10, 40), y + height / 2]
  assert.ok(width > 0)
  // Real touches, so the page's own scrolling could get in the way as on a phone.
  const devtools = await context.newCDPSession(page)
  const touch = (type, dx) => devtools.send('Input.dispatchTouchEvent', {type, touchPoints: type === 'touchEnd' ? [] : [{x: from + dx, y: middle}]})
  await touch('touchStart', 0)
  for (const dx of [8, 20, 40, 60, 75]) await touch('touchMove', dx)
  return () => touch('touchEnd', 0)
}

export const run = async ({page, context, browserName, app, alice, bob, roomId, signIn, step, shot}) => {
  // Encrypted, and what's written there isn't, so all of it has a warning.
  const say = async (body, more) => (await (await plainText(bob, roomId, body, more)).json()).event_id
  const answering = id => ({'m.relates_to': {'m.in_reply_to': {event_id: id}}})
  await bob.setDisplayName(`bob${'x'.repeat(60)}`)
  const longId = await say(`a long story ${'that goes on and on '.repeat(30)}https://example.org/${'x'.repeat(200)}`)
  await say('what a story', answering(longId))
  // A document's sender chooses its name: here a long one that turns its end around, with a line of its own.
  const shownName = `plan for sunday ${'x'.repeat(250)}fdp.exe`
  const documentId = await say(shownName.replace(' sunday', '\nsunday').replace('fdp', '\u202Efdp'), {msgtype: 'm.file', url: 'mxc://localhost/nothing', info: {mimetype: 'application/pdf'}})
  await say('see you on sunday', answering(documentId))
  const lastId = await say('are you coming tonight?')
  await alice.sendStateEvent(roomId, 'm.room.pinned_events', {pinned: [lastId, longId]}, '')

  await page.goto(app)
  await signIn()
  await openRoom(page, /Secret plans/)
  const box = page.getByLabel('Message', {exact: true})
  const row = text => page.locator('.message', {has: page.locator('.text', {hasText: text})})
  const asked = row('are you coming tonight?')
  const mode = page.locator('.mode')
  const callOff = async () => {
    await press(mode.getByRole('button', {name: 'Cancel'}))
    await mode.waitFor({state: 'detached'})
  }
  await asked.waitFor()

  await box.fill('half a')
  await box.blur() // or the browser gives it the focus back when the menu closes
  await (await menuOf(page, 'are you coming tonight?')).getByRole('button', {name: 'Reply', exact: true}).click()
  await mode.getByText(/^Replying to bobx/).waitFor()
  await until('the text box to be ready for typing', () => box.evaluate(element => element === document.activeElement))
  assert.equal(await box.inputValue(), 'half a', 'what was typed must stay')
  await shot('replying')
  await box.fill('yes, at eight')
  await page.getByRole('button', {name: 'Send'}).click()
  await row('yes, at eight').locator('.quote', {hasText: 'are you coming tonight?'}).getByText('Not encrypted').waitFor()
  await mode.waitFor({state: 'detached'})
  step('a reply from the menu goes on with what was typed, and quotes what it answers')

  if (browserName === 'chromium') { // the others have neither real touches nor a touchpad here, and made-up ones are in the fast tests
    const letGo = await swipe(page, context, asked.locator('.bubble'))
    await page.locator('.message[data-swipe=ready]').waitFor()
    await shot('swiping')
    await letGo()
    await mode.getByText(/^Replying to bobx/).waitFor()
    await callOff()
    step('swiping a message answers it')

    // The way it looks on the way there lasts only while fingers move, so the page itself remembers it.
    await asked.locator('.bubble').evaluate(bubble => new MutationObserver(() => {
      if (bubble.parentElement.dataset.swipe === 'ready') document.body.dataset.ready ??= document.querySelector('.mode') ? 'and answered already' : 'and waiting'
    }).observe(bubble.parentElement, {attributeFilter: ['data-swipe']}))
    await page.evaluate(() => addEventListener('wheel', ({defaultPrevented}) => { if (!defaultPrevented) document.body.dataset.unprevented = '' }, {passive: true}))
    await until('the reply', async () => {
      await asked.locator('.bubble').hover()
      // Together, because after a pause it's another swipe.
      await Promise.all([30, 30, 30, 30].map(dx => page.mouse.wheel(-dx, 0)))
      return mode.waitFor({timeout: 1000}).then(() => true, () => false)
    })
    assert.equal(await page.evaluate(() => document.body.dataset.ready), 'and waiting', 'it answers only once the fingers rest')
    await shot('swiped-on-touchpad')
    assert.equal(await page.evaluate(() => document.body.dataset.unprevented), undefined, 'or Safari may go back a page')
    await page.locator('.message[data-swipe]').waitFor({state: 'detached'})
    await callOff()
    step('so do two fingers on a touchpad')
  }

  const assertFits = async what => {
    const tooWide = await page.locator('.composer, .timeline, .bubble, .text, .quote, .quote b').evaluateAll(all => all.filter(element => element.scrollWidth > element.clientWidth).map(element => element.className || element.textContent))
    assert.deepEqual(tooWide, [], `${what} may neither widen the page nor be cut off at its edge`)
  }
  await row('what a story').locator('.quote', {hasText: 'a long story'}).waitFor()
  await row('see you on sunday').locator('.quote span').getByText(shownName, {exact: true}).waitFor()
  await shot('long-quotes')
  await assertFits('a long name, a long original and its quote, and a document with its quote')
  await (await pressLong(page, page.locator(`[data-event="${longId}"] .bubble`))).getByRole('button', {name: 'Reply', exact: true}).click()
  await mode.locator('q', {hasText: 'a long story'}).waitFor()
  await shot('replying-to-long')
  await assertFits('answering something long')
  await callOff()
  const menu = await pressLong(page, page.locator(`[data-event="${documentId}"] .bubble`))
  await menu.locator('.menu-about span').getByText(shownName, {exact: true}).waitFor()
  await shot('menu-of-document')
  await menu.getByRole('button', {name: 'Reply', exact: true}).click()
  await mode.locator('q').getByText(shownName, {exact: true}).waitFor()
  await shot('replying-to-document')
  await assertFits('answering a document')
  await callOff()
  step('long names, texts and documents fit the screen, in their quotes and over the text box, and a document’s name is the right way round')

  // The longest there is, on the narrowest phone, from somebody whose name says something, and beside the way to all.
  await page.setViewportSize({width: 320, height: 640})
  const line = page.getByRole('region', {name: 'Pinned', exact: true})
  await line.getByText('All 2').waitFor()
  await line.locator('.trust').waitFor()
  const room = await line.evaluate(element => {
    const [name, words, warning, all] = ['.pinned-words > b', '.pinned-words > span', '.trust', 'a'].map(what => element.querySelector(what))
    name.textContent = 'Ann: The door code is now 4711, call me if it fails'
    warning.textContent = 'The sender doesn’t match the device that encrypted this'
    return {words: words.offsetWidth, isWhole: warning.scrollWidth <= warning.clientWidth, right: warning.getBoundingClientRect().right, all: all.getBoundingClientRect().left}
  })
  await shot('long-warning')
  assert.ok(room.isWhole && room.right <= room.all, `the warning can be read: ${JSON.stringify(room)}`)
  assert.ok(room.words > 60, `and the words are still there: ${JSON.stringify(room)}`)
  step('the warning at a pinned message can be read on the narrowest phone')
}

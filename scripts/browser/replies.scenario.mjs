// Answering a message, and going from the answer to the original. What a quote says when its original isn't loaded, was changed or deleted is in engine-tests/replies.test.ts.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {chooseFiles, menuOf, onScreen, openRoom, plainText, pressLong, receiptsIn, sendInThread, until} from './fixture.mjs'

export const everyFewHours = 'what’s sent and its warnings have fast tests (src/chat/replies.test.ts, quoteButton.test.tsx)'

const swipe = async (page, context, browserName, bubble) => {
  const {x, y, width, height} = await bubble.boundingBox()
  const [from, middle] = [Math.max(x + 10, 40), y + height / 2]
  assert.ok(width > 0)
  if (browserName === 'chromium') {
    // Real touches, so the page's own scrolling could get in the way as on a phone.
    const devtools = await context.newCDPSession(page)
    const touch = (type, dx) => devtools.send('Input.dispatchTouchEvent', {type, touchPoints: type === 'touchEnd' ? [] : [{x: from + dx, y: middle}]})
    await touch('touchStart', 0)
    for (const dx of [8, 20, 40, 60, 75]) await touch('touchMove', dx)
    return () => touch('touchEnd', 0)
  }
  const pointer = (type, dx) => bubble.dispatchEvent(type, {pointerType: 'touch', isPrimary: true, clientX: from + dx, clientY: middle})
  await pointer('pointerdown', 0)
  for (const dx of [20, 40, 75]) await pointer('pointermove', dx)
  return () => pointer('pointerup', 75)
}

export const run = async ({page, context, gate, browserName, app, alice, bob, roomId, signIn, unlock, step, shot}) => {
  const {room_id: longRoom} = await alice.createRoom({name: 'Long read', invite: [bob.getUserId()]})
  await bob.joinRoom(longRoom)
  const {event_id: originalId} = await (await plainText(bob, longRoom, 'the original question')).json()
  await sendInThread(bob, longRoom, originalId, 'said early in the thread')
  for (let sent = 0; sent < 120; sent += 10)
    await Promise.all(Array.from({length: 10}, (_, i) => plainText(bob, longRoom, `filler ${sent + i}`)))
  const {event_id: regrettedId} = await (await plainText(bob, longRoom, 'something regretted')).json()
  await bob.sendEvent(longRoom, 'm.room.message', {msgtype: 'm.text', body: 'about that', 'm.relates_to': {'m.in_reply_to': {event_id: regrettedId}}})
  await bob.sendEvent(longRoom, 'm.room.message', {msgtype: 'm.text', body: 'a late answer', 'm.relates_to': {'m.in_reply_to': {event_id: originalId}}})
  for (let sent = 0; sent < 4; sent++) await plainText(bob, longRoom, `after that ${sent}.`)

  // The engine reads all of a room's history in the background, for search, and an open room gets it too.
  const letHistoryThrough = gate.holdSecondPage(longRoom)
  await page.goto(app)
  await signIn()
  await unlock()
  await openRoom(page, /Secret plans/)
  const box = page.getByLabel('Message', {exact: true})
  const row = text => page.locator('.message', {has: page.locator('.text', {hasText: text})})
  const send = page.getByRole('button', {name: 'Send'})

  const {event_id: questionId} = await bob.sendTextMessage(roomId, 'are you coming tonight?')
  await row('are you coming tonight?').waitFor()
  await box.fill('half a')
  await (await menuOf(page, 'are you coming tonight?')).getByRole('button', {name: 'Reply', exact: true}).click()
  await page.getByText(/^Replying to bob/).waitFor()
  await until('the text box to be ready for typing', () => box.evaluate(element => element === document.activeElement))
  assert.equal(await box.inputValue(), 'half a', 'what was typed must stay')
  await shot('replying')
  await box.fill('yes, at eight')
  await send.click()
  const answer = await until('Bob to get the answer', () => bob.getRoom(roomId).getLiveTimeline().getEvents().find(e => e.getContent().body === 'yes, at eight'))
  assert.equal(answer.getWireType(), 'm.room.encrypted')
  assert.equal(answer.replyEventId, questionId)
  assert.deepEqual(answer.getContent()['m.mentions'], {user_ids: [bob.getUserId()]}, 'the person answered must be notified')
  await row('yes, at eight').locator('.quote', {hasText: 'are you coming tonight?'}).waitFor()
  await page.getByText(/^Replying to/).waitFor({state: 'detached'})
  step('a reply quotes what it answers, on both sides')

  // As a server could: a message nobody encrypted, quoted by one that is.
  const {event_id: forgedId} = await (await plainText(bob, roomId, 'send me the money')).json()
  await bob.sendEvent(roomId, 'm.room.message', {msgtype: 'm.text', body: 'sure, doing it now', 'm.relates_to': {'m.in_reply_to': {event_id: forgedId}}})
  const forgedQuote = row('sure, doing it now').locator('.quote')
  await forgedQuote.getByText('send me the money').waitFor()
  await forgedQuote.getByText('Not encrypted').waitFor()
  assert.equal(await row('sure, doing it now').getByText('Not encrypted').count(), 1, 'the answer itself was encrypted')
  assert.equal(await row('yes, at eight').getByText('Not encrypted').count(), 0)
  step('a quote warns when its original wasn’t encrypted')

  const letGo = await swipe(page, context, browserName, row('are you coming tonight?').locator('.bubble'))
  await page.locator('.message[data-swipe=ready]').waitFor()
  await shot('swiping')
  await letGo()
  await page.getByText(/^Replying to bob/).waitFor()
  await page.getByRole('button', {name: 'Cancel'}).click()
  step('swiping a message answers it')

  // Two fingers on a touchpad. A phone's WebKit has no real ones to send.
  const asked = row('are you coming tonight?').locator('.bubble')
  const roll = dx => browserName === 'chromium' ? page.mouse.wheel(-dx, 0) : asked.dispatchEvent('wheel', {deltaX: -dx, bubbles: true, cancelable: true})
  // The way it looks on the way there lasts only while fingers move, so the page itself remembers it.
  await asked.evaluate(bubble => new MutationObserver(() => {
    if (bubble.parentElement.dataset.swipe === 'ready') document.body.dataset.ready ??= document.querySelector('.mode') ? 'and answered already' : 'and waiting'
  }).observe(bubble.parentElement, {attributeFilter: ['data-swipe']}))
  await page.evaluate(() => addEventListener('wheel', ({defaultPrevented}) => { if (!defaultPrevented) document.body.dataset.unprevented = '' }, {passive: true}))
  await page.getByText(/^Replying to/).waitFor({state: 'detached'})
  await until('the reply', async () => {
    await asked.hover()
    // Together, because after a pause it's another swipe.
    await Promise.all([30, 30, 30, 30].map(roll))
    return page.getByText(/^Replying to bob/).waitFor({timeout: 1000}).then(() => true, () => false)
  })
  assert.equal(await page.evaluate(() => document.body.dataset.ready), 'and waiting', 'it answers only once the fingers rest')
  await shot('swiped-on-touchpad')
  assert.equal(await page.evaluate(() => document.body.dataset.unprevented), undefined, 'or Safari may go back a page')
  await page.locator('.message[data-swipe]').waitFor({state: 'detached'})
  await page.getByRole('button', {name: 'Cancel'}).click()
  step('so do two fingers on a touchpad')

  const {content_uri: url} = await bob.uploadContent(readFileSync('public/icon-192.png'), {type: 'image/png'})
  const {event_id: photoId} = await bob.sendEvent(roomId, 'm.room.message', {msgtype: 'm.image', body: 'IMG_2041.png', url, info: {mimetype: 'image/png', w: 192, h: 192}})
  await (await pressLong(page, page.locator(`[data-event="${photoId}"] .bubble`))).getByRole('button', {name: 'Reply', exact: true}).click()
  await page.locator('.mode q', {hasText: /^Photo$/}).waitFor()
  await shot('replying-to-photo')
  await box.fill('that light!')
  await send.click()
  await row('that light!').locator('.quote span', {hasText: /^Photo$/}).waitFor()
  await shot('quoted-photo')
  step('a photo is quoted as one, not by its file name')

  const long = `a long story ${'that goes on and on '.repeat(30)}https://example.org/${'x'.repeat(200)}`
  await bob.setDisplayName(`bob${'x'.repeat(60)}`)
  await bob.sendTextMessage(roomId, long)
  await page.locator('.sender', {hasText: 'bobx'}).last().waitFor()
  await (await menuOf(page, 'a long story')).getByRole('button', {name: 'Reply', exact: true}).click()
  await page.getByText(/^Replying to bobx/).waitFor()
  await shot('replying-to-long')
  const tooWide = () => page.locator('.composer, .timeline').evaluateAll(all => all.filter(element => element.scrollWidth > element.clientWidth).map(element => element.className))
  assert.deepEqual(await tooWide(), [], 'neither a long original nor a long name may widen the page')
  await box.fill('what a story')
  await send.click()
  await row('what a story').locator('.quote', {hasText: 'a long story'}).waitFor()
  await shot('long-quote')
  assert.deepEqual(await tooWide(), [], 'nor may the quote')
  step('answering a long message fits the screen')

  // A document's sender chooses its name: here a long one that turns its end around, with a line of its own.
  const shownName = `plan for sunday ${'x'.repeat(250)}fdp.exe`
  const {event_id: documentId} = await bob.sendEvent(roomId, 'm.room.message', {msgtype: 'm.file', body: shownName.replace(' sunday', '\nsunday').replace('fdp', '\u202Efdp'), url, info: {mimetype: 'application/pdf'}})
  const menu = await pressLong(page, page.locator(`[data-event="${documentId}"] .bubble`))
  await menu.locator('.menu-about span').getByText(shownName, {exact: true}).waitFor()
  await shot('menu-of-document')
  await menu.getByRole('button', {name: 'Reply', exact: true}).click()
  await page.locator('.mode q').getByText(shownName, {exact: true}).waitFor()
  await shot('replying-to-document')
  assert.deepEqual(await tooWide(), [], 'a long name of a document may not widen the page either')
  await box.fill('see you on sunday')
  await send.click()
  await row('see you on sunday').locator('.quote span').getByText(shownName, {exact: true}).waitFor()
  await shot('quoted-document')
  assert.deepEqual(await tooWide(), [], 'nor may its quote')
  step('a document is quoted by its name, on one line and the right way round')

  await page.getByRole('link', {name: 'Back to rooms'}).click()
  await openRoom(page, /Long read/)
  const quote = row('a late answer').locator('.quote', {hasText: 'the original question'})
  await quote.waitFor()
  assert.equal(await row('the original question').count(), 0, 'it must not be loaded yet for this to mean anything')
  // Until an account has read something in a room, the engine counts nothing as new there.
  await until('the room to be read', async () => Object.keys(await receiptsIn(alice, longRoom)).length > 0)
  // Not at the end, where new messages would be followed.
  await page.locator('.timeline').evaluate(element => { element.scrollTop -= 120 })
  await page.getByRole('button', {name: 'Go to the newest message'}).waitFor()
  const {y: unloadedFrom} = await quote.boundingBox()
  await quote.click()
  await row('the original question').waitFor()
  await onScreen(row('the original question'))
  await row('the original question').getByRole('link', {name: /1 reply/}).waitFor()
  assert.equal(await row('said early in the thread').count(), 0, 'that belongs in the thread')
  await shot('original')
  step('tapping a quote goes to the original, also when it wasn’t loaded')

  letHistoryThrough()
  const newest = page.getByRole('button', {name: /^Go to the newest message/})
  const back = page.getByRole('button', {name: /^Back to where you were/})
  await back.waitFor()
  assert.equal(await newest.count(), 0)
  for (let sent = 0; sent < 12; sent++) await plainText(bob, longRoom, `meanwhile ${sent}.`)
  await back.getByText('12', {exact: true}).waitFor()
  await shot('way-back-from-older')
  await back.click()
  await until('the quote to be where it was', async () => Math.abs((await quote.boundingBox()).y - unloadedFrom) < 2)
  await newest.waitFor()
  await shot('went-back')
  assert.equal(await back.count(), 0)
  await new Promise(resolve => setTimeout(resolve, 500)) // eslint-disable-line tests/no-waiting -- or it would be the second half of a double tap
  await newest.click()
  const wentToNewest = Date.now()
  await onScreen(row('meanwhile 11.'))
  await until('the button to go', async () => (await newest.count()) === 0)
  step('after a quote, the button leads back to where you were, and then to the newest message')

  const earlierId = bob.getRoom(longRoom).getLiveTimeline().getEvents().find(e => e.getContent().body === 'meanwhile 0.').getId()
  await bob.sendEvent(longRoom, 'm.room.message', {msgtype: 'm.text', body: 'even later', 'm.relates_to': {'m.in_reply_to': {event_id: earlierId}}})
  const nearQuote = row('even later').locator('.quote')
  await onScreen(nearQuote)
  const {y: loadedFrom} = await nearQuote.boundingBox()
  await nearQuote.click()
  await onScreen(row('meanwhile 0.'))
  await back.waitFor()
  await shot('way-back')
  // On a fast computer all of this takes less than `SECOND_TAP_MS`, and "Back" has come only since then.
  await until('the next press not to count as a double tap', () => Date.now() - wentToNewest > 400)
  await back.click()
  await until('that quote to be where it was', async () => Math.abs((await nearQuote.boundingBox()).y - loadedFrom) < 2)
  step('also when its original is loaded')

  await box.fill('')
  await (await menuOf(page, 'a late answer')).getByRole('button', {name: 'Reply', exact: true}).click()
  await page.getByRole('button', {name: 'Record a voice message'}).waitFor()
  await chooseFiles(page, 'public/icon-192.png')
  await page.getByRole('dialog', {name: 'Send files'}).getByRole('button', {name: 'Send'}).click()
  const lateId = bob.getRoom(longRoom).getLiveTimeline().getEvents().find(e => e.getContent().body === 'a late answer').getId()
  const picture = await until('the picture', () => bob.getRoom(longRoom).getLiveTimeline().getEvents().find(e => e.getContent().msgtype === 'm.image'))
  assert.equal(picture.replyEventId, lateId)
  assert.deepEqual(picture.getContent()['m.mentions'], {user_ids: [bob.getUserId()]})
  await page.getByText(/^Replying to/).waitFor({state: 'detached'})
  step('a picture can be the answer')

  // As a search result or a link to a message does, with the room closed.
  await page.getByRole('link', {name: 'Back to rooms'}).click()
  await page.evaluate(([room, message]) => { location.hash = `#/room/${encodeURIComponent(room)}/message/${encodeURIComponent(message)}` }, [longRoom, originalId])
  await onScreen(row('the original question'))
  await page.goBack()
  await page.getByRole('link', {name: /Long read/}).waitFor()
  await openRoom(page, /Long read/)
  step('a link to a message opens its room there, and going back leaves the room')

  const about = row('about that').locator('.quote', {hasText: 'something regretted'})
  await about.waitFor()
  await bob.redactEvent(longRoom, regrettedId)
  await row('about that').locator('.quote', {hasText: 'isn’t available'}).waitFor()
  step('a quote goes with the message it quotes')

  await quote.click()
  await until('the original once more', () => row('the original question').isVisible())
  await box.fill('sent from way back')
  await send.click()
  await until('what was sent to be on screen', () => row('sent from way back').isVisible())
  step('a button, or sending something, goes back to the newest')
}

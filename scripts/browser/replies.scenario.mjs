// Answering a message, and going from the answer to the original.
import assert from 'node:assert/strict'
import {menuOf, openRoom, plainText, until} from './fixture.mjs'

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
  await bob.sendEvent(longRoom, 'm.room.message', {msgtype: 'm.text', body: 'said early in the thread',
    'm.relates_to': {rel_type: 'm.thread', event_id: originalId, is_falling_back: true, 'm.in_reply_to': {event_id: originalId}}})
  for (let sent = 0; sent < 120; sent += 10)
    await Promise.all(Array.from({length: 10}, (_, i) => plainText(bob, longRoom, `filler ${sent + i}`)))
  const {event_id: regrettedId} = await (await plainText(bob, longRoom, 'something regretted')).json()
  await bob.sendEvent(longRoom, 'm.room.message', {msgtype: 'm.text', body: 'about that', 'm.relates_to': {'m.in_reply_to': {event_id: regrettedId}}})
  await bob.sendEvent(longRoom, 'm.room.message', {msgtype: 'm.text', body: 'a late answer', 'm.relates_to': {'m.in_reply_to': {event_id: originalId}}})

  // The engine reads all of a room's history in the background, for search, and an open room gets it too.
  const letHistoryThrough = gate.holdSecondPage()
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
  await (await menuOf(page, 'are you coming tonight?')).getByRole('button', {name: 'Reply'}).click()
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
  assert.equal(await page.getByText(/^Replying to/).count(), 0)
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

  const {event_id: rootId} = await bob.sendTextMessage(roomId, 'which film?')
  await bob.sendEvent(roomId, 'm.room.message', {msgtype: 'm.text', body: 'the long one',
    'm.relates_to': {rel_type: 'm.thread', event_id: rootId, is_falling_back: true, 'm.in_reply_to': {event_id: rootId}}})
  await row('the long one').locator('.quote', {hasText: 'In a thread'}).getByText('which film?').waitFor()
  assert.equal(await row('which film?').locator('.quote').count(), 0, 'what the thread is about answers nothing itself')
  await (await menuOf(page, 'the long one')).getByRole('button', {name: 'Reply'}).click()
  await box.fill('too long')
  await send.click()
  const inThread = await until('the answer in the thread', () => bob.getRoom(roomId).findEventById(rootId)?.getThread()?.events.find(e => e.getContent().body === 'too long')
    ?? bob.getRoom(roomId).getLiveTimeline().getEvents().find(e => e.getContent().body === 'too long'))
  assert.deepEqual([inThread.getWireContent()['m.relates_to'].rel_type, inThread.getWireContent()['m.relates_to'].event_id], ['m.thread', rootId])
  await shot('thread')
  step('a message in a thread says what it’s about, and answering it stays there')

  await page.getByRole('link', {name: 'Back to rooms'}).click()
  await openRoom(page, /Long read/)
  const quote = row('a late answer').locator('.quote', {hasText: 'the original question'})
  await quote.waitFor()
  assert.equal(await row('the original question').count(), 0, 'it must not be loaded yet for this to mean anything')
  await quote.click()
  letHistoryThrough()
  await row('the original question').waitFor()
  await until('the original to be on screen', () => row('the original question').evaluate(element => {
    const {top, bottom} = element.getBoundingClientRect()
    return top >= 0 && bottom <= innerHeight
  }))
  assert.equal(await row('said early in the thread').count(), 1, 'messages in threads must not be missing around it')
  await shot('original')
  step('tapping a quote goes to the original, also when it wasn’t loaded')

  const texts = await page.locator('.message .text').allInnerTexts()
  const fillers = Array.from({length: 120}, (_, i) => `filler ${i}`)
  assert.deepEqual(texts.filter(text => text.startsWith('filler')).sort(), fillers.sort(), 'each message once, none missing')
  step('nothing between there and the newest message is missing, or there twice')

  await quote.click()
  await until('the original again', () => row('the original question').isVisible())
  await page.getByRole('button', {name: 'Go to the newest message'}).click()
  await until('the newest message', () => row('a late answer').isVisible())
  await until('the button to go', async () => (await page.getByRole('button', {name: 'Go to the newest message'}).count()) === 0)
  await box.fill('')
  await (await menuOf(page, 'a late answer')).getByRole('button', {name: 'Reply'}).click()
  await page.getByRole('button', {name: 'Record a voice message'}).waitFor()
  await page.getByLabel('Attach a file').setInputFiles('public/icon-192.png')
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
  await until('the message a link leads to', async () => await row('the original question').count() && row('the original question').evaluate(element => {
    const {top, bottom} = element.getBoundingClientRect()
    return top >= 0 && bottom <= innerHeight && getComputedStyle(element).visibility === 'visible'
  }))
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

  await quote.click()
  await (await menuOf(page, 'said early in the thread')).getByRole('button', {name: 'Reply'}).click()
  await box.fill('better late')
  await send.click()
  const late = await until('the late answer', () => [...bob.getRoom(longRoom).getLiveTimeline().getEvents(), ...bob.getRoom(longRoom).getThreads().flatMap(thread => thread.events)]
    .find(e => e.getContent().body === 'better late'))
  assert.equal(late.getContent()['m.relates_to'].event_id, originalId)
  assert.equal(late.getContent()['m.relates_to'].rel_type, 'm.thread')
  assert.deepEqual(late.getContent()['m.mentions'], {user_ids: [bob.getUserId()]})
  await row('better late').waitFor()
  step('answering something old in a thread stays there and notifies its sender')
}

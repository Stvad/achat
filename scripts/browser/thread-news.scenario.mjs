// Finding what's new in threads, and getting to it from everywhere.
import assert from 'node:assert/strict'
import {eventsIn, menuOf, onScreen, openRoom, plainText, post, pressLong, pressThreads, pretendPush, receiptsIn, sendInThread, until} from './fixture.mjs'

export const everyFewHours = 'what’s new has random tests (threadNews.fuzz.test.ts), and the warning at a reply has a fast one (Preview.test.tsx)'

// With notifications on, and some on the screen: the page sees those that `showing` set.
export const prepare = async (context, about) => {
  await pretendPush(context, about)
  await context.addInitScript(() => {
    if (!localStorage.getItem('achat.notifications')) localStorage.setItem('achat.notifications', '{"wanted":true}')
    const shown = () => JSON.parse(localStorage.getItem('test.shown') ?? '[]')
    const close = tag => localStorage.setItem('test.shown', JSON.stringify(shown().filter(other => other.tag !== tag)))
    ServiceWorkerRegistration.prototype.getNotifications = async () => shown().map(one => ({...one, close: () => close(one.tag)}))
    // The service worker, which takes them down, knows only real ones.
    const postMessage = ServiceWorker.prototype.postMessage
    ServiceWorker.prototype.postMessage = function (data, ports) {
      if (!data?.takeDown) return postMessage.call(this, data, ports)
      data.takeDown.forEach(({tag}) => close(tag))
      ports[0].postMessage('done')
    }
  })
}

export const run = async ({browserName, page, app, gate, homeserver, alice, bob, roomId, signIn, unlock, step, shot}) => {
  const {room_id: longRoom} = await alice.createRoom({name: 'Long read', invite: [bob.getUserId()]})
  await bob.joinRoom(longRoom)
  const {event_id: farId} = await (await plainText(bob, longRoom, 'asked long ago')).json()
  await sendInThread(bob, longRoom, farId, 'answered long ago')
  for (let sent = 0; sent < 120; sent += 10) await Promise.all(Array.from({length: 10}, (_, i) => plainText(bob, longRoom, `filler ${sent + i}.`)))

  await page.goto(app)
  await signIn()
  await unlock()
  const thread = page.getByRole('region', {name: 'Thread', exact: true})
  const list = page.getByRole('region', {name: 'Threads'})
  const inThread = page.getByLabel('Reply in the thread', {exact: true})
  const inRoom = page.getByLabel('Message', {exact: true})
  const news = page.getByRole('button', {name: /^Threads, /})
  const rowIn = (where, text) => where.locator('.message', {has: page.locator('.text', {hasText: text})})
  const room = page.locator('.conversation')
  /** Only what's near the screen is drawn, so what's further up has to be scrolled to. */
  const farUp = (where, text) => until(`“${text}” further up`, async () => {
    await where.locator('.timeline').evaluate(element => { element.scrollTop = 0 })
    return rowIn(where, text).count()
  })
  const back = where => where.getByRole('button', {name: 'Back to the conversation'}).click()
  const toList = () => page.getByRole('link', {name: 'Back to rooms'}).click()
  const badge = name => page.getByRole('link', {name}).locator('.badge')
  const goTo = (...parts) => page.evaluate(address => { location.hash = address }, `#/room/${parts.map(encodeURIComponent).join('/')}`)
  /** Each with the messages that it's about, as the service worker notes them (`compose` in public/sw.js). `threadId` is missing where it couldn't say. */
  const showing = all => page.evaluate(given => localStorage.setItem('test.shown', JSON.stringify(given)),
    all.map(({tag, threadId, ids}) => ({tag, data: {threadId, ids, arrived: ids.at(-1)}})))
  const shows = async (what, ...tags) => {
    if (browserName !== 'chromium') return // the others offer no push here
    await until(what, () => page.evaluate(expected => JSON.stringify(JSON.parse(localStorage.getItem('test.shown') ?? '[]').map(({tag}) => tag)) === expected, JSON.stringify(tags)))
  }
  const said = body => until(`Bob to get “${body}”`, () => eventsIn(bob, roomId).find(event => event.getContent().body === body))
  const threadOf = event => (event.getWireContent()['m.relates_to']?.rel_type === 'm.thread' ? event.getWireContent()['m.relates_to'].event_id : null)

  /** Whoever goes back at the very moment that it shows can be faster than achat, and then it stays new. */
  const readInThread = (id, threadId) => until('it to count as read in the thread', async () => (await receiptsIn(alice, roomId))[id]?.['m.read']?.[alice.getUserId()]?.thread_id === threadId)

  await openRoom(page, /Secret plans/)
  const {event_id: rootId} = await bob.sendTextMessage(roomId, 'who brings what?')
  await rowIn(room, 'who brings what?').waitFor()
  // Just after starting, achat first makes sure that nothing is missing above it.
  await until('it to count as read', async () => alice.getUserId() in ((await receiptsIn(alice, roomId))[rootId]?.['m.read'] ?? {}))
  await toList()
  await until('the count to go', async () => !(await badge(/Secret plans/).count()))
  // WebKit keeps what earlier runs had stored outside of the profile, and the search finds that too.
  const ofThisRun = `nr${Date.now()}`
  const {event_id: firstId} = await sendInThread(bob, roomId, rootId, `I bring the salad ${ofThisRun}`)
  await badge(/Secret plans/).getByText('1', {exact: true}).waitFor()
  await openRoom(page, /Secret plans/)
  const start = rowIn(room, 'who brings what?').getByRole('link', {name: /repl(y|ies)/})
  await start.getByText('1 new').waitFor()
  assert.equal(await page.locator('.unread-line').count(), 0, 'nothing in the room itself is new')
  await news.waitFor()
  await shot('room')
  await pressThreads(page, /^Threads, /)
  await rowIn(thread, 'I bring the salad').waitFor()
  await readInThread(firstId, rootId)
  await back(thread)
  await rowIn(room, 'who brings what?').waitFor()
  await until('nothing to be marked as new', async () => await news.count() + await start.locator('.badge').count() === 0)
  await pressThreads(page, 'Threads')
  await list.getByRole('link', {name: /who brings what\?/}).waitFor()
  await back(list)
  await toList()
  await until('the badge to go', async () => !(await badge(/Secret plans/).count()))
  step('a reply shows on the conversation and on the message it’s about until it’s read, and the header leads right to it, and to all threads once it is')

  const {event_id: otherId} = await bob.sendTextMessage(roomId, 'when do we meet?')
  await openRoom(page, /Secret plans/)
  await rowIn(room, 'when do we meet?').waitFor()
  const {event_id: dressingId} = await sendInThread(bob, roomId, rootId, 'and the dressing')
  const {event_id: noonId} = await sendInThread(bob, roomId, otherId, 'at noon')
  await pressThreads(page, 'Threads, 2 new')
  const [salad, meeting] = [list.getByRole('link', {name: /who brings what\?/}), list.getByRole('link', {name: /when do we meet\?/})]
  for (const one of [salad, meeting]) await one.getByText('New', {exact: true}).waitFor()
  await shot('list')
  await salad.click()
  await rowIn(thread, 'and the dressing').waitFor()
  await readInThread(dressingId, rootId)
  await back(thread)
  await salad.getByText('New', {exact: true}).waitFor({state: 'detached'})
  await meeting.getByText('New', {exact: true}).waitFor() // the list can take a moment to be there again
  await back(list)
  await pressThreads(page, 'Threads, 1 new')
  await rowIn(thread, 'at noon').waitFor()
  await readInThread(noonId, otherId)
  await back(thread)
  await thread.waitFor({state: 'detached'})
  await until('nothing to be marked as new', async () => await news.count() === 0)
  await toList()
  step('with news in more than one thread it leads to their list, until only one is left')

  const sayInPassing = body => bob.sendEvent(roomId, 'm.room.message', {msgtype: 'm.notice', body, 'm.relates_to': {rel_type: 'm.thread', event_id: rootId}})
  const row = name => page.locator('.rooms > li', {has: page.getByRole('link', {name})})
  await plainText(bob, longRoom, 'still reading.')
  await row(/Long read/).getByText('still reading.').waitFor()
  await sayInPassing('looking for a bowl')
  await openRoom(page, /Secret plans/)
  await start.getByText('looking for a bowl').waitFor()
  await toList()
  await row(/Secret plans/).getByText('at noon').waitFor()
  await until('the other room to be above it still', async () => /Long read/.test(await page.locator('.rooms a').first().innerText()))
  await openRoom(page, /Secret plans/)
  await sendInThread(bob, roomId, rootId, 'I bring a bowl')
  const {event_id: spoonsId} = await sayInPassing('looking for spoons')
  await start.getByText('looking for spoons').waitFor()
  await start.getByText('1 new').waitFor() // with the other two it would be 3
  await shot('in-passing')
  await start.click()
  await rowIn(thread, 'looking for spoons').waitFor()
  await readInThread(spoonsId, rootId)
  await back(thread)
  await until('nothing to be marked as new', async () => await news.count() + await start.locator('.badge').count() === 0)
  await sayInPassing('looking for plates')
  await start.getByText('looking for plates').waitFor()
  await toList()
  const {event_id: foundId} = await sendInThread(bob, roomId, rootId, 'found everything')
  await badge(/Secret plans/).getByText('1', {exact: true}).waitFor()
  await openRoom(page, /Secret plans/)
  await start.getByText('1 new').click()
  await rowIn(thread, 'found everything').waitFor()
  await readInThread(foundId, rootId)
  await back(thread)
  await toList()
  await until('the badge to go', async () => !(await badge(/Secret plans/).count()))
  step('what a program says in passing in a thread shows there, isn’t counted as new, and changes nothing in the room list')

  // More than one answer of the server holds, after which the engine counts only the newest ones.
  await page.context().setOffline(true)
  await sendInThread(bob, roomId, rootId, 'said while you were away')
  for (let sent = 0; sent < 60; sent += 10) await Promise.all(Array.from({length: 10}, (_, i) => sayInPassing(`step ${sent + i}`)))
  const {event_id: lastStepId} = await sayInPassing('the last step')
  // The request that was open already can bring the reply before the steps. So older messages wait until the steps are there.
  const older = Promise.withResolvers()
  gate.meddle = ({path}) => (/\/messages\?/.test(path) ? {before: () => older.promise} : undefined)
  await page.context().setOffline(false)
  await row(/Secret plans/).getByText(/^(1 new|New) in threads$/).waitFor() // rather than the last step, and never how many steps there are
  gate.meddle = null
  older.resolve()
  await row(/Secret plans/).getByText('said while you were away').waitFor()
  await openRoom(page, /Secret plans/)
  await start.getByText('1 new').click()
  await rowIn(thread, 'said while you were away').waitFor()
  await until('all of it to count as read', async () => {
    await rowIn(thread, 'the last step').scrollIntoViewIfNeeded() // it goes to the first new one, once it has them all
    return (await receiptsIn(alice, roomId))[lastStepId]?.['m.read']?.[alice.getUserId()]?.thread_id === rootId
  })
  await back(thread)
  await toList()
  await until('the badge to go', async () => !(await badge(/Secret plans/).count()))
  step('it doesn’t hide a reply that came before much of that while the device was offline')

  const {event_id: knivesId} = await sendInThread(bob, roomId, rootId, 'I bring the knives')
  const {event_id: besidesId} = await bob.sendTextMessage(roomId, 'who else is coming?')
  await badge(/Secret plans/).getByText('2', {exact: true}).waitFor()
  const [anywhere, inItself, inItsThread] = [roomId, `${roomId} room`, `${roomId} ${rootId}`] // `tagOf` in public/sw.js
  await showing([
    {tag: anywhere, ids: [knivesId, besidesId]}, {tag: inItself, threadId: null, ids: [besidesId]}, {tag: inItsThread, threadId: rootId, ids: [knivesId]},
    {tag: `${roomId} $read`, threadId: rootId, ids: [foundId]}, // read long ago
  ])
  await openRoom(page, /Secret plans/)
  await rowIn(room, 'who else is coming?').waitFor()
  await until('it to count as read in the room', async () => (await receiptsIn(alice, roomId))[besidesId]?.['m.read']?.[alice.getUserId()])
  await toList()
  await badge(/Secret plans/).getByText('1', {exact: true}).waitFor()
  await shows('only what is about the room itself to go', anywhere, inItsThread)
  await page.getByRole('link', {name: /Secret plans/}).getByText('1 new in threads').waitFor() // not what was read
  await openRoom(page, /Secret plans/)
  await start.getByText('1 new').click()
  await rowIn(thread, 'I bring the knives').waitFor()
  await readInThread(knivesId, rootId)
  await back(thread)
  await toList()
  await until('the badge to go', async () => !(await badge(/Secret plans/).count()))
  await shows('the thread’s to go once it’s read')
  step('reading the room leaves what’s in a thread marked as new, and its notification, and the list says that it’s in a thread')

  await openRoom(page, /Long read/)
  await rowIn(room, 'filler 119.').waitFor()
  await toList()
  const {event_id: lateId} = await sendInThread(bob, longRoom, farId, 'one more thing')
  await badge(/Long read/).waitFor()
  await openRoom(page, /Long read/)
  await pressThreads(page, /^Threads, /)
  await rowIn(thread, 'one more thing').waitFor()
  await rowIn(thread, 'asked long ago').waitFor()
  await until('it to count as read there', async () => (await receiptsIn(alice, longRoom))[lateId]?.['m.read']?.[alice.getUserId()])
  await back(thread)
  await page.getByRole('heading', {name: 'Long read'}).getByRole('link').click()
  await page.getByRole('region', {name: 'About'}).getByRole('link', {name: 'Threads', exact: true}).click()
  await list.getByRole('link', {name: /asked long ago/}).waitFor() // of which the room hasn't loaded the message
  await back(list)
  await page.evaluate(() => { location.hash = '#/' })
  step('so does a reply to something from long ago')

  const markAsRead = async () => {
    const menu = await pressLong(page, page.getByRole('link', {name: /Long read/}))
    await menu.getByRole('button', {name: 'Mark as read'}).click()
    await until('nothing to be new', async () => !(await badge(/Long read/).count()))
  }
  // The room itself has unread messages. Their badge would be taken for that of the reply, and what comes after a press stays new.
  await markAsRead()
  const {event_id: anotherId} = await sendInThread(bob, longRoom, farId, 'and another')
  await badge(/Long read/).waitFor()
  await markAsRead()
  const {event_id: elsewhereId} = await sendInThread(bob, longRoom, farId, 'read on the other device')
  await badge(/Long read/).waitFor()
  await showing([{tag: `${longRoom} ${farId}`, threadId: farId, ids: [anotherId, elsewhereId]}])
  const answer = await post(`${homeserver}/_matrix/client/v3/rooms/${longRoom}/receipt/m.read/${elsewhereId}`, alice.getAccessToken(), {thread_id: farId})
  assert.equal(answer.status, 200)
  await until('what was read elsewhere to be read here', async () => !(await badge(/Long read/).count()))
  await shows('its notification to go as well')
  const {event_id: slipId} = await (await plainText(bob, longRoom, 'a slip')).json()
  await bob.sendEvent(longRoom, 'm.room.message', {msgtype: 'm.notice', body: 'looking around', 'm.relates_to': {rel_type: 'm.thread', event_id: farId}})
  await row(/Long read/).getByText('a slip').waitFor()
  await bob.redactEvent(longRoom, slipId)
  await row(/Long read/).getByText('read on the other device').waitFor()
  step('threads can be marked as read from outside, and those read on another device are read here')

  const {event_id: untoldId} = await sendInThread(bob, longRoom, farId, 'read just before closing')
  await badge(/Long read/).waitFor()
  const closed = Promise.withResolvers()
  let isAsked = false
  // It never gets to the server, also not once the page is gone.
  gate.meddle = ({method, path}) => {
    if (method !== 'POST' || !/\/receipt\//.test(path)) return undefined
    isAsked ||= decodeURIComponent(path).includes(untoldId)
    return closed.promise.then(() => ({status: 503}))
  }
  await markAsRead()
  await until('achat to tell the server', () => isAsked)
  assert.equal((await receiptsIn(alice, longRoom))[untoldId]?.['m.read']?.[alice.getUserId()], undefined)
  gate.meddle = null
  await page.reload()
  closed.resolve()
  await row(/Long read/).waitFor()
  await until('the server to hear of it after all', async () => (await receiptsIn(alice, longRoom))[untoldId]?.['m.read']?.[alice.getUserId()]?.thread_id === farId, 30_000)
  assert.equal(await badge(/Long read/).count(), 0)
  step('what was read is told also when achat was closed before the server had heard of it')

  const {event_id: secondId} = await sendInThread(bob, roomId, rootId, 'and some bread')
  await goTo(roomId, 'message', firstId)
  await onScreen(rowIn(thread, 'I bring the salad'))
  assert.equal(await page.evaluate(() => location.hash), `#/room/${encodeURIComponent(roomId)}/thread/${encodeURIComponent(rootId)}`)
  await page.goBack()
  await page.getByRole('link', {name: /Secret plans/}).waitFor()
  await goTo(roomId, 'arrived', secondId) // as a tap on a notification does
  await rowIn(thread, 'and some bread').waitFor()
  await goTo(roomId, 'arrived', secondId) // and once more while it's open
  await until('it to lead there again', () => page.evaluate(() => !location.hash.includes('/arrived/')))
  await rowIn(thread, 'and some bread').waitFor()
  await back(thread)
  await thread.waitFor({state: 'detached'})
  await rowIn(room, 'who brings what?').waitFor()
  await bob.sendEvent(roomId, 'm.room.message', {msgtype: 'm.text', body: 'white bread?', 'm.relates_to': {'m.in_reply_to': {event_id: secondId}}})
  await rowIn(room, 'white bread?').locator('.quote', {hasText: 'and some bread'}).click()
  await onScreen(rowIn(thread, 'and some bread'))
  const {event_id: outsideId} = await bob.sendTextMessage(roomId, 'said in the room')
  await bob.sendEvent(roomId, 'm.room.message', {msgtype: 'm.text', body: 'about what you said', 'm.relates_to': {rel_type: 'm.thread', event_id: rootId, 'm.in_reply_to': {event_id: outsideId}}})
  await rowIn(thread, 'about what you said').locator('.quote', {hasText: 'said in the room'}).click()
  await thread.waitFor({state: 'detached'})
  await onScreen(rowIn(room, 'said in the room'))
  await toList()
  await page.getByLabel('Search', {exact: true}).fill(ofThisRun)
  await page.getByRole('region', {name: 'Messages'}).getByRole('link', {name: /salad/}).click()
  await onScreen(rowIn(thread, 'I bring the salad'))
  step('links, notifications, quotes and search results lead to the thread or the room, wherever the message is')

  await (await pressLong(page, rowIn(thread, 'I bring the salad').locator('.bubble'))).getByRole('button', {name: 'Remind me'}).click()
  await page.getByRole('region', {name: 'Remind me'}).getByRole('button', {name: /In an hour/}).click()
  await rowIn(thread, 'I bring the salad').getByRole('link', {name: /⏰/}).waitFor()
  await page.evaluate(() => { location.hash = '#/screen/reminders' })
  await page.getByRole('region', {name: 'Reminders'}).getByRole('link', {name: /I bring the salad/}).click()
  await onScreen(rowIn(thread, 'I bring the salad'))
  step('a reminder about a reply is set in its thread and leads back into it')

  gate.sendsToForbid = 1
  await inThread.fill('I bring nothing')
  await page.getByRole('button', {name: 'Send', exact: true}).click()
  await thread.locator('[data-status=failed]').waitFor()
  await back(thread)
  await rowIn(room, 'who brings what?').getByText('Not sent').waitFor()
  await sendInThread(bob, roomId, otherId, 'or at one')
  await rowIn(room, 'when do we meet?').getByText('1 new').waitFor() // the only one with news, and not the one meant
  await pressThreads(page, 'Threads, something wasn’t sent')
  await list.getByRole('link', {name: /who brings what\?/}).getByText('Not sent').waitFor()
  await list.getByRole('link', {name: /who brings what\?/}).click()
  await thread.getByRole('button', {name: 'Not sent'}).click()
  await page.getByRole('dialog').getByRole('button', {name: 'Try again'}).click()
  assert.equal(threadOf(await said('I bring nothing')), rootId)
  await thread.locator('[data-status=failed]').waitFor({state: 'detached'})
  await back(thread)
  await back(list)
  step('something that didn’t send in a thread shows in the room, and can be tried again')

  await page.setViewportSize({width: 1280, height: 800})
  await start.click()
  await rowIn(thread, 'and some bread').waitFor()
  assert.ok(await rowIn(room, 'white bread?').isVisible(), 'the room must still be there')
  await shot('beside')
  await page.emulateMedia({colorScheme: 'dark'})
  await shot('beside-dark')
  await page.emulateMedia({colorScheme: null})
  await inRoom.fill('meant for all')
  await room.getByRole('button', {name: 'Send', exact: true}).click()
  await inThread.fill('meant for few')
  await thread.getByRole('button', {name: 'Send', exact: true}).click()
  assert.deepEqual([threadOf(await said('meant for all')), threadOf(await said('meant for few'))], [null, rootId])
  await onScreen(rowIn(room, 'meant for all'))
  const paste = where => where.evaluate(element => {
    const data = new DataTransfer()
    data.items.add(new File(['x'], 'pasted.txt', {type: 'text/plain'}))
    element.dispatchEvent(new ClipboardEvent('paste', {clipboardData: data, bubbles: true}))
  })
  for (const [box, threadId] of [[inRoom, null], [inThread, rootId]]) {
    await paste(box)
    const staged = page.getByRole('dialog', {name: 'Send files'})
    await staged.waitFor()
    assert.equal(await staged.count(), 1)
    const before = eventsIn(bob, roomId).filter(event => event.getContent().body === 'pasted.txt').length
    await staged.getByRole('button', {name: 'Send'}).click()
    const sent = await until('what was pasted', () => eventsIn(bob, roomId).filter(event => event.getContent().body === 'pasted.txt').slice(before)[0])
    assert.equal(threadOf(sent), threadId)
  }
  await rowIn(thread, 'about what you said').locator('.quote').click()
  await onScreen(rowIn(room, 'said in the room'))
  assert.equal(await thread.count(), 1, 'the room is next to it, so there’s no need to leave')
  await (await menuOf(page, 'white bread?')).getByRole('button', {name: 'Reply in a thread'}).click()
  await thread.getByText('white bread?').waitFor()
  await back(thread)
  await thread.waitFor({state: 'detached'})
  assert.ok(await rowIn(room, 'white bread?').isVisible(), 'closing one must not lead to the one before')
  for (const text of ['who brings what?', 'said in the room', 'who brings what?']) {
    await (await pressLong(page, rowIn(room, text).locator('.bubble'))).getByRole('button', {name: 'Reply in a thread'}).click()
    await farUp(thread, text)
  }
  await back(thread)
  await thread.waitFor({state: 'detached'})
  step('on a wide screen the thread is beside the room, and each gets what’s meant for it')

  await bob.redactEvent(roomId, rootId)
  await rowIn(room, 'This message was deleted').getByRole('link', {name: /replies/}).click()
  await farUp(thread, 'This message was deleted')
  await rowIn(thread, 'I bring the salad').waitFor()
  await shot('deleted')
  step('a thread stays when the message it’s about is deleted')

  await bob.setDisplayName('Someone whose name goes on for longer than any line has room for')
  await fetch(`${bob.baseUrl}/_matrix/client/v3/rooms/${roomId}/send/m.room.message/${crypto.randomUUID()}`, {
    method: 'PUT', headers: {Authorization: `Bearer ${bob.getAccessToken()}`},
    body: JSON.stringify({msgtype: 'm.text', body: 'believe me', 'm.relates_to': {rel_type: 'm.thread', event_id: rootId}}),
  })
  await page.setViewportSize({width: 390, height: 844})
  await goTo(roomId)
  const preview = room.locator('.thread-replies', {hasText: 'believe me'})
  const warning = preview.getByText('Not encrypted')
  await warning.waitFor()
  await shot('warning')
  const [inside, around] = await Promise.all([warning.boundingBox(), preview.boundingBox()])
  assert.ok(inside.x + inside.width <= around.x + around.width, 'a long name must not push the warning out of sight')
  assert.ok((await preview.getByText('believe me').boundingBox()).width > 30)
  step('a reply that the server could have forged is marked in the room too')
}

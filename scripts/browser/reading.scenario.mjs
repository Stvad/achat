// Where a conversation opens, who has seen what, and who is typing.
import assert from 'node:assert/strict'
import {openRoom, openSettings, plainText, until} from './fixture.mjs'

export const run = async ({page, app, gate, homeserver, alice, bob, roomId, signIn, unlock, step, shot}) => {
  const {room_id: busyRoom} = await alice.createRoom({name: 'Busy room', invite: [bob.getUserId()]})
  await bob.joinRoom(busyRoom)
  const {event_id: lastRead} = await (await plainText(bob, busyRoom, 'read long ago')).json()
  await fetch(`${homeserver}/_matrix/client/v3/rooms/${busyRoom}/receipt/m.read.private/${lastRead}`, {
    method: 'POST', headers: {Authorization: `Bearer ${alice.getAccessToken()}`}, body: '{}',
  })
  for (let sent = 0; sent < 80; sent++) await plainText(bob, busyRoom, `news ${sent}.`)

  const letHistoryThrough = gate.holdSecondPage()
  await page.goto(app)
  await signIn()
  await unlock()
  await openSettings(page)
  assert.ok(await page.getByLabel(/How far you’ve read/).isChecked())
  assert.ok(await page.getByLabel(/That you’re typing/).isChecked())
  await page.goBack()

  const text = body => page.locator('.message .text', {hasText: body})
  const line = page.locator('.unread-line')
  const onScreen = locator => locator.evaluate(element => {
    const [{top, bottom}, frame] = [element.getBoundingClientRect(), document.querySelector('.timeline').getBoundingClientRect()]
    return top >= frame.top && bottom <= frame.bottom
  })
  const receiptOf = (client, user, room) => client.getRoom(room).getReadReceiptForUserId(user, true, 'm.read')?.eventId
  const newest = page.getByRole('button', {name: 'Go to the newest message'})
  // Until it's done opening, the app doesn't know what was read before, so scrolling says nothing.
  const opensAtNewest = async () => await text('news 79.').count() && await onScreen(text('news 79.')) && !(await page.locator('.timeline[data-opening]').count())
  const back = () => page.getByRole('link', {name: 'Back to rooms'}).click()

  await openRoom(page, /Busy room/)
  await until('it to stop waiting for old messages', opensAtNewest)
  assert.equal(await line.count(), 0)
  await new Promise(resolve => setTimeout(resolve, 1000)) // Longer than it takes to say that something was read.
  assert.equal(receiptOf(bob, alice.getUserId(), busyRoom), undefined, 'what’s above was never seen, so nothing counts as read')
  await back()
  letHistoryThrough()
  step('when it can’t find the first unread message in time, it marks nothing as read')

  await openRoom(page, /Busy room/)
  await line.waitFor()
  await until('the first unread message to be on screen', () => onScreen(text('news 0.')))
  assert.ok(await onScreen(line))
  await shot('unread')
  await newest.waitFor()
  const rowAfterLine = await line.evaluate(element => element.nextElementSibling.innerText)
  assert.match(rowAfterLine, /news 0\./)
  step('a room opens at the first unread message, even when that’s far back')

  await until('what was on screen to count as read', () => /^\$/.test(receiptOf(bob, alice.getUserId(), busyRoom) ?? ''))
  await back()
  await openRoom(page, /Busy room/)
  await line.waitFor()
  assert.doesNotMatch(await line.evaluate(element => element.nextElementSibling.innerText), /news 0\./, 'reading must have moved on')
  await newest.click()
  await until('the newest', async () => await text('news 79.').count() && onScreen(text('news 79.')))
  await back()
  await until('the unread count to go', async () => (await page.getByRole('link', {name: /Busy room/}).locator('.badge').count()) === 0)
  await openRoom(page, /Busy room/)
  await until('it to open at the newest', opensAtNewest)
  assert.equal(await line.count(), 0)
  step('it goes on from where you stopped, and everything read stays read')

  await page.locator('.timeline').evaluate(element => { element.scrollTop -= 400 })
  await newest.waitFor()
  for (let sent = 0; sent < 40; sent++) await plainText(bob, busyRoom, `more ${sent}.`)
  await until('the new messages', () => text('more 39.').count())
  await text('more 10.').evaluate(element => element.scrollIntoView({block: 'end'}))
  const readText = () => bob.getRoom(busyRoom).findEventById(receiptOf(bob, alice.getUserId(), busyRoom))?.getContent().body ?? ''
  await until('the ones on screen to count as read', () => /^more/.test(readText()))
  assert.ok(Number(/\d+/.exec(readText())[0]) < 20, `those further down were not on screen, but she read up to “${readText()}”`)
  await back()
  step('messages that arrive while you’re further up count as read once you get to them')

  await openRoom(page, /Secret plans/)
  const box = page.getByLabel('Message', {exact: true})
  await box.fill('did you see this?')
  await until('Bob to see her typing', () => bob.getRoom(roomId).getMember(alice.getUserId()).typing)
  await page.getByRole('button', {name: 'Send'}).click()
  const question = await until('the question', () => bob.getRoom(roomId).getLiveTimeline().getEvents().find(e => e.getContent().body === 'did you see this?'))
  await until('her typing to end', () => !bob.getRoom(roomId).getMember(alice.getUserId()).typing)
  assert.equal(await page.getByText(/^Seen by/).count(), 0)
  await bob.sendReadReceipt(question)
  await page.locator('.message', {hasText: 'did you see this?'}).getByText(/^Seen by bob/).waitFor()
  await bob.sendTyping(roomId, true, 10_000)
  await page.getByText(/^bob\S* is typing…/).waitFor()
  await shot('seen-and-typing')
  const {event_id: answerId} = await bob.sendTextMessage(roomId, 'yes!')
  await bob.sendTyping(roomId, false, 0)
  await page.getByText(/^Seen by/).waitFor({state: 'detached'})
  await page.getByText(/is typing…/).waitFor({state: 'detached'})
  await until('Bob to see that she read it', () => receiptOf(bob, alice.getUserId(), roomId) === answerId)
  step('both sides see what was read and who is typing')

  await back()
  await openSettings(page)
  await page.getByLabel(/How far you’ve read/).uncheck()
  await page.getByLabel(/That you’re typing/).uncheck()
  await shot('sharing')
  await page.goBack()
  await page.reload()
  await openRoom(page, /Secret plans/)
  await box.fill('a secret thought')
  const {event_id: lastId} = await bob.sendTextMessage(roomId, 'still there?')
  await text('still there?').waitFor()
  let asked = 0
  const readPrivately = async () => {
    // Synapse gives the same answer to the same first sync for two minutes, so each one asks for something else.
    const filter = encodeURIComponent(JSON.stringify({room: {timeline: {limit: ++asked}}}))
    const sync = await (await fetch(`${homeserver}/_matrix/client/v3/sync?filter=${filter}`, {headers: {Authorization: `Bearer ${alice.getAccessToken()}`}})).json()
    const receipts = sync.rooms.join[roomId].ephemeral.events.find(({type}) => type === 'm.receipt')?.content ?? {}
    return !!receipts[lastId]?.['m.read.private']?.[alice.getUserId()]
  }
  await until('it to count as read for her', readPrivately)
  assert.equal(receiptOf(bob, alice.getUserId(), roomId), answerId, 'Bob must not learn that she read it')
  assert.equal(bob.getRoom(roomId).getMember(alice.getUserId()).typing, false)
  step('turned off, nobody is told, also after a restart')
}

// What counts as read, here and for others: what was on the screen, and nothing that somebody jumped past. And who is typing.
import assert from 'node:assert/strict'
import {inTens, onScreen, openRoom, openSettings, plainText, receiptsIn, until} from './fixture.mjs'

export const everyFewHours = 'that nobody is told once it’s turned off has fast tests (reading.test.ts)'

/** More than it draws at first, and than a page of history brings. */
const NEWS = 70
const MENTIONS = [25, 45]

export const run = async ({page, app, homeserver, alice, bob, roomId, signIn, unlock, step, shot}) => {
  const me = alice.getUserId()
  const {room_id: busyRoom} = await alice.createRoom({name: 'Busy room', invite: [bob.getUserId()]})
  await bob.joinRoom(busyRoom)
  const {event_id: lastRead} = await (await plainText(bob, busyRoom, 'read long ago')).json()
  await fetch(`${homeserver}/_matrix/client/v3/rooms/${busyRoom}/receipt/m.read.private/${lastRead}`, {
    method: 'POST', headers: {Authorization: `Bearer ${alice.getAccessToken()}`}, body: '{}',
  })
  const ids = []
  const sayNews = async n => { ids[n] = (await (await plainText(bob, busyRoom, `news ${n}.`)).json()).event_id }
  /** From one to the other, which are the first and the last of them. */
  const sayFrom = async (first, last) => {
    await sayNews(first)
    await inTens(last - first - 1, i => sayNews(first + 1 + i))
    await sayNews(last)
  }
  const askAt = async n => { ids[n] = (await bob.sendMessage(busyRoom, {msgtype: 'm.text', body: `${me} what do you think of ${n}?`, 'm.mentions': {user_ids: [me]}})).event_id }
  await sayFrom(0, MENTIONS[0] - 1)
  await askAt(MENTIONS[0])
  await sayFrom(MENTIONS[0] + 1, MENTIONS[1] - 1)
  await askAt(MENTIONS[1])
  await sayFrom(MENTIONS[1] + 1, NEWS - 1)

  await page.goto(app)
  await signIn()
  await unlock()
  await openSettings(page)
  assert.ok(await page.getByLabel(/How far you’ve read/).isChecked())
  assert.ok(await page.getByLabel(/That you’re typing/).isChecked())
  await page.goBack()

  const text = body => page.locator('.message .text', {hasText: body})
  const mention = n => text(`what do you think of ${n}?`)
  const line = page.locator('.unread-line')
  const afterLine = () => line.evaluate(element => element.nextElementSibling.querySelector('.text').textContent)
  const box = page.getByLabel('Message', {exact: true})
  const receiptOf = (client, user, room) => client.getRoom(room).getReadReceiptForUserId(user, true, 'm.read')?.eventId
  const newest = page.getByRole('button', {name: /^Go to the newest message/})
  const toMention = page.getByRole('button', {name: /mentions? you$/})
  const back = () => page.getByRole('link', {name: 'Back to rooms'}).click()
  /** The last message that the server tells others to be read. */
  const readTo = async () => {
    const receipts = await receiptsIn(bob, busyRoom)
    return ids.findLastIndex(id => receipts[id]?.['m.read']?.[me])
  }

  await openRoom(page, /Busy room/)
  await onScreen(text('news 0.'))
  await onScreen(line)
  assert.equal(await afterLine(), 'news 0.')
  await toMention.waitFor()
  assert.match(await newest.getAttribute('aria-label'), /, \d+ new$/)
  assert.match(await toMention.innerText(), /^@\s*2$/)
  await shot('unread')
  step('a room opens at the first unread message, even when that’s far back, and says how much is new below')

  await newest.click()
  await onScreen(text(`news ${NEWS - 1}.`))
  await newest.waitFor({state: 'detached'})
  assert.match(await toMention.innerText(), /^@\s*2$/, 'jumping past a mention isn’t seeing it')
  await shot('jumped-past')
  await until('the server to hear of what’s before the mention', async () => await readTo() === MENTIONS[0] - 1)
  await new Promise(resolve => setTimeout(resolve, 1000)) // eslint-disable-line tests/no-waiting -- longer than it takes to say that something was read
  assert.equal(await readTo(), MENTIONS[0] - 1, 'and of nothing after it')
  await back()
  await page.getByRole('link', {name: /Busy room/}).locator('.badge').waitFor()
  await openRoom(page, /Busy room/)
  await onScreen(mention(MENTIONS[0]))
  await until('the line above it', async () => (await afterLine()).includes(`of ${MENTIONS[0]}?`))
  step('↓ past a mention doesn’t have it count as read, here or for the server, and the next time the room opens there')

  await toMention.click()
  await onScreen(mention(MENTIONS[1]))
  await toMention.waitFor({state: 'detached'})
  await newest.click()
  await onScreen(text(`news ${NEWS - 1}.`))
  await until('everything to count as read', async () => await readTo() === NEWS - 1)
  await back()
  await until('the unread count to go', async () => (await page.getByRole('link', {name: /Busy room/}).locator('.badge').count()) === 0)
  await openRoom(page, /Busy room/)
  await onScreen(text(`news ${NEWS - 1}.`))
  await until('it to be open', async () => !(await page.locator('.timeline[data-opening]').count()))
  assert.equal(await line.count(), 0)
  step('@ leads to the next one, and once both were seen, the end counts as read and stays so')

  await page.locator('.timeline').evaluate(element => { element.scrollTop -= 400 })
  await newest.waitFor()
  const {x, y} = await newest.boundingBox()
  await page.locator('.conversation h2 a').click()
  await page.locator('.panel').waitFor()
  assert.ok(await page.evaluate(([x, y]) => document.elementFromPoint(x, y).closest('.panel') !== null, [x + 20, y + 20]), 'a page over the conversation covers its buttons')
  await page.goBack()
  await page.locator('.panel').waitFor({state: 'detached'})
  await back()
  step('a page over the conversation covers its buttons')

  await openRoom(page, /Secret plans/)
  await box.fill('did you see this?')
  await until('Bob to see her typing', () => bob.getRoom(roomId).getMember(alice.getUserId()).typing)
  await page.getByRole('button', {name: 'Send'}).click()
  const question = await until('the question', () => bob.getRoom(roomId).getLiveTimeline().getEvents().find(e => e.getContent().body === 'did you see this?'))
  await until('her typing to end', () => !bob.getRoom(roomId).getMember(alice.getUserId()).typing)
  assert.equal(await page.getByRole('button', {name: /^Seen by/}).count(), 0)
  await bob.sendReadReceipt(question)
  await page.locator('.message', {hasText: 'did you see this?'}).getByRole('button', {name: /^Seen by bob/}).waitFor()
  const lastRow = page.locator('.message').last()
  const before = await lastRow.boundingBox()
  await bob.sendTyping(roomId, true, 10_000)
  const typing = page.getByText(/^bob\S* is typing…/)
  await typing.waitFor()
  const now = await lastRow.boundingBox()
  assert.deepEqual(now, before, 'nothing may move because someone types')
  const typingLine = await typing.boundingBox()
  assert.ok(typingLine.y >= now.y + now.height, 'nor may it cover the newest message')
  const touched = await page.evaluate(([x, y]) => document.elementFromPoint(x, y).closest('.timeline') !== null, [typingLine.x + 30, typingLine.y + 5])
  assert.ok(touched, 'what lies under the line can still be touched')
  await shot('seen-and-typing')
  const {event_id: answerId} = await bob.sendTextMessage(roomId, 'yes!')
  await bob.sendTyping(roomId, false, 0)
  await page.getByRole('button', {name: /^Seen by/}).waitFor({state: 'detached'})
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
  await until('it to count as read for her', async () => (await receiptsIn(alice, roomId))[lastId]?.['m.read.private']?.[alice.getUserId()])
  assert.equal(receiptOf(bob, alice.getUserId(), roomId), answerId, 'Bob must not learn that she read it')
  assert.equal(bob.getRoom(roomId).getMember(alice.getUserId()).typing, false)
  step('turned off, nobody is told, also after a restart')
}

// The buttons over the end of a conversation: how much is new below, and the way to a message that mentions you.
import assert from 'node:assert/strict'
import {onScreen, openRoom, plainText, receiptsIn, until} from './fixture.mjs'

export const everyFewHours = 'what counts as read has random tests (useSeen.fuzz.test.tsx)'

const NEWS = 60
const MENTIONS = [20, 35]
/** Further down than two screens. */
const FAR = 48

export const run = async ({page, app, homeserver, alice, bob, signIn, unlock, step, shot}) => {
  const me = alice.getUserId()
  const {room_id: room} = await alice.createRoom({name: 'Trip', invite: [bob.getUserId()]})
  await bob.joinRoom(room)
  const {event_id: lastRead} = await (await plainText(bob, room, 'read long ago')).json()
  const readElsewhere = eventId => fetch(`${homeserver}/_matrix/client/v3/rooms/${room}/receipt/m.read.private/${eventId}`, {method: 'POST', headers: {Authorization: `Bearer ${alice.getAccessToken()}`}, body: '{}'})
  await readElsewhere(lastRead)
  const ids = []
  for (let n = 0; n < NEWS; n++) {
    const {event_id: id} = MENTIONS.includes(n)
      ? await bob.sendMessage(room, {msgtype: 'm.text', body: `${me} what do you think of ${n}?`, 'm.mentions': {user_ids: [me]}})
      : await (await plainText(bob, room, `news ${n}.`)).json()
    ids.push(id)
  }
  const row = text => page.locator('.message', {hasText: text})
  const mention = n => row(`what do you think of ${n}?`)
  const newest = page.getByRole('button', {name: /^Go to the newest message/})
  const toMention = page.getByRole('button', {name: /mentions? you$/})
  /** The last message that the server knows to be read. */
  const readTo = async () => {
    const receipts = await receiptsIn(bob, room)
    return Math.max(-1, ...ids.flatMap((id, n) => (receipts[id]?.['m.read']?.[me] ? [n] : [])))
  }

  const longEnough = () => new Promise(resolve => setTimeout(resolve, 1000)) // eslint-disable-line tests/no-waiting -- longer than it takes to say that something was read

  await page.goto(app)
  await signIn()
  await unlock()
  await openRoom(page, /Trip/)
  await onScreen(row('news 0.'))
  await toMention.waitFor()
  assert.match(await newest.getAttribute('aria-label'), /, \d+ new$/)
  assert.match(await toMention.innerText(), /^@\s*2$/)
  await shot('unread')

  await newest.click()
  await onScreen(row(`news ${NEWS - 1}.`))
  await newest.waitFor({state: 'detached'})
  assert.match(await toMention.innerText(), /^@\s*2$/, 'jumping past a mention isn’t seeing it')
  await shot('jumped-past')
  await until('the server to hear of what’s before the mention', async () => await readTo() === MENTIONS[0] - 1)
  await longEnough()
  assert.equal(await readTo(), MENTIONS[0] - 1, 'and of nothing after it')
  step('↓ says how much is new, and jumping past a mention doesn’t have it count as read, here or on another device')

  await page.getByRole('link', {name: 'Back to rooms'}).click()
  await page.getByRole('link', {name: /Trip/}).locator('.badge').waitFor()
  await openRoom(page, /Trip/)
  await onScreen(mention(MENTIONS[0]))
  assert.ok(await page.locator('.unread-line').evaluate((line, text) => line.nextElementSibling.innerText.includes(text), `of ${MENTIONS[0]}?`))
  step('the next time, the conversation opens at the mention')

  await toMention.click()
  await onScreen(mention(MENTIONS[1]))
  await toMention.waitFor({state: 'detached'})
  await newest.click()
  await onScreen(row(`news ${NEWS - 1}.`))
  await until('everything to count as read', async () => await readTo() === NEWS - 1)
  step('@ leads to the next one, and once they’ve been seen, the end counts as read')

  await page.locator('.timeline').evaluate(element => { element.scrollTop = 0 })
  await newest.waitFor()
  await bob.sendMessage(room, {msgtype: 'm.text', body: `${me} are you there?`, 'm.mentions': {user_ids: [me]}})
  for (let n = 0; n < 30; n++) await plainText(bob, room, `later ${n}.`)
  await until('the news below', async () => /, 31 new$/.test(await newest.getAttribute('aria-label')))
  await newest.click()
  await onScreen(row('later 29.'))
  await toMention.waitFor()
  await page.getByLabel('Message', {exact: true}).press('Escape')
  await toMention.waitFor({state: 'detached'})
  const {event_id: last} = await (await plainText(bob, room, 'and one more')).json()
  await onScreen(row('and one more'))
  await until('what comes after that to count as read', async () => !!(await receiptsIn(bob, room))[last]?.['m.read']?.[me])
  step('“Mark as read” is an answer, too, and then reading goes on')

  await page.locator('.timeline').evaluate(element => { element.scrollTop = 0 })
  await newest.waitFor()
  const {event_id: asked} = await bob.sendMessage(room, {msgtype: 'm.text', body: `${me} did you get that?`, 'm.mentions': {user_ids: [me]}})
  for (let n = 0; n < 30; n++) await plainText(bob, room, `much later ${n}.`)
  await until('the news below', async () => /, 31 new$/.test(await newest.getAttribute('aria-label')))
  await newest.click()
  await onScreen(row('much later 29.'))
  await toMention.waitFor()
  await readElsewhere(asked)
  await toMention.waitFor({state: 'detached'})
  const {event_id: end} = await (await plainText(bob, room, 'the very last')).json()
  await until('reading to go on', async () => !!(await receiptsIn(bob, room))[end]?.['m.read']?.[me])
  step('a mention that was read on another device is no longer held here')

  await page.locator('.timeline').evaluate(element => { element.scrollTop = 0 })
  await newest.waitFor()
  await bob.sendMessage(room, {msgtype: 'm.text', body: `${me} shall we go?`, 'm.mentions': {user_ids: [me]}})
  for (let n = 0; n < 30; n++) await plainText(bob, room, `in the end ${n}.`)
  await until('the news below', async () => /, 31 new$/.test(await newest.getAttribute('aria-label')))
  await newest.click()
  await onScreen(row('in the end 29.'))
  await toMention.waitFor()
  await page.getByLabel('Message', {exact: true}).fill('yes, let’s')
  await page.getByRole('button', {name: 'Send'}).click()
  await toMention.waitFor({state: 'detached'})
  const {event_id: reply} = await (await plainText(bob, room, 'great')).json()
  await until('reading to go on after that', async () => !!(await receiptsIn(bob, room))[reply]?.['m.read']?.[me])
  step('writing something says that all before it was read')

  const {room_id: other} = await alice.createRoom({name: 'Choir', invite: [bob.getUserId()]})
  await bob.joinRoom(other)
  const songs = []
  for (let n = 0; n < NEWS; n++) {
    const {event_id: id} = n === FAR
      ? await bob.sendMessage(other, {msgtype: 'm.text', body: `${me} will you sing?`, 'm.mentions': {user_ids: [me]}})
      : await (await plainText(bob, other, `song ${n}.`)).json()
    songs.push(id)
  }
  const songsRead = async () => {
    const receipts = await receiptsIn(bob, other)
    return Math.max(-1, ...songs.flatMap((id, n) => (receipts[id]?.['m.read']?.[me] ? [n] : [])))
  }
  await page.getByRole('link', {name: 'Back to rooms'}).click()
  await openRoom(page, /Choir/)
  await onScreen(row('song 0.'))
  await until('the first screen to count as read', async () => await songsRead() >= 0)
  await toMention.click()
  await onScreen(row('will you sing?'))
  await longEnough()
  const stoppedAt = await songsRead()
  assert.ok(stoppedAt < FAR - 1, `nobody has seen all that’s before the mention, but ${stoppedAt} was read`)
  await page.getByRole('link', {name: 'Back to rooms'}).click()
  await openRoom(page, /Choir/)
  await until('the conversation to open where they had stopped', async () => await page.locator('.unread-line + .message .text').textContent() === `song ${stoppedAt + 1}.`)
  await onScreen(page.locator('.unread-line'))
  step('what @ leads past stays new, on other devices too, and the conversation opens there the next time')

  await toMention.click()
  await onScreen(row('will you sing?'))
  await until('the end', () => page.locator('.timeline').evaluate(element => {
    element.scrollTop += 300
    return element.scrollHeight - element.clientHeight - element.scrollTop < 2
  }))
  const done = page.getByRole('button', {name: /that you jumped over as read$/})
  await done.waitFor()
  await shot('jumped-over')
  await longEnough()
  assert.ok(await songsRead() < FAR - 1, 'reading on further down says nothing of those')
  await done.click()
  await until('all of it to count as read', async () => await songsRead() === NEWS - 1)
  await done.waitFor({state: 'detached'})
  step('and at the end, ↓ is done with it')
}

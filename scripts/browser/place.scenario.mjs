// Keeping your place when a lot was missed, so that the room starts over with its newest messages.
import assert from 'node:assert/strict'
import {openRoom, plainText, until} from './fixture.mjs'

export const run = async ({page, app, context, alice, bob, signIn, unlock, step, shot}) => {
  const {room_id: roomId} = await alice.createRoom({name: 'Busy room', invite: [bob.getUserId()]})
  await bob.joinRoom(roomId)
  for (let sent = 0; sent < 60; sent++) await plainText(bob, roomId, `news ${sent}.`)
  await page.goto(app)
  await signIn()
  await unlock()
  await page.getByText('What others see').click()
  await page.getByLabel(/How far you’ve read/).check()
  await openRoom(page, /Busy room/)
  const timeline = page.locator('.timeline')
  const text = body => page.locator('.message .text', {hasText: body})
  await until('the room to be ready', async () => !(await page.locator('.timeline[data-opening]').count()) && await text('news 59.').count())
  const reading = text('news 30.')
  await until('older messages', async () => {
    await timeline.evaluate(element => { element.scrollTop = 0 })
    return reading.count()
  })
  const settled = () => page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))))
  await reading.evaluate(element => element.scrollIntoView({block: 'center'}))
  await settled()
  const before = (await reading.boundingBox()).y

  await context.setOffline(true)
  for (let sent = 0; sent < 70; sent++) await plainText(bob, roomId, `later ${sent}.`)
  await context.setOffline(false)
  await until('the newest message', () => text('later 69.').count(), 20_000)
  await until('the place to be found again', async () => !(await page.locator('.timeline[data-opening]').count()) && await reading.count())
  await settled()
  await shot('kept')
  assert.ok(Math.abs((await reading.boundingBox()).y - before) < 3, 'what was being read must be where it was')
  await new Promise(resolve => setTimeout(resolve, 1000)) // Longer than it takes to say that something was read.
  const lastRead = bob.getRoom(roomId).getReadReceiptForUserId(alice.getUserId(), true, 'm.read')?.eventId
  const readText = bob.getRoom(roomId).findEventById(lastRead)?.getContent().body
  assert.doesNotMatch(readText ?? '', /later/, 'what was missed wasn’t read')
  const later = (await page.locator('.message .text').allInnerTexts()).filter(body => body.startsWith('later'))
  assert.deepEqual(later, Array.from({length: 70}, (_, i) => `later ${i}.`))
  step('after missing a lot, you’re still where you were reading, and the rest is unread')

  await page.getByRole('button', {name: 'Go to the newest message'}).click()
  await until('it all to be read', () => {
    const id = bob.getRoom(roomId).getReadReceiptForUserId(alice.getUserId(), true, 'm.read')?.eventId
    return bob.getRoom(roomId).findEventById(id)?.getContent().body === 'later 69.'
  })
  step('and the button marks it read')
}

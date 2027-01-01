// Keeping your place when a lot was missed, so that the room starts over with its newest messages.
import assert from 'node:assert/strict'
import {onScreen, openRoom, plainText, until} from './fixture.mjs'

export const everyFewHours = 'keeping one’s place has random tests (keepPlace.fuzz.test.tsx)'

export const run = async ({page, gate, app, context, alice, bob, signIn, unlock, step, shot}) => {
  const {room_id: roomId} = await alice.createRoom({name: 'Busy room', invite: [bob.getUserId()]})
  await bob.joinRoom(roomId)
  for (let sent = 0; sent < 60; sent++) await plainText(bob, roomId, `news ${sent}.`)
  await page.goto(app)
  await signIn()
  await unlock()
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
  const read = async () => {
    await reading.evaluate(element => element.scrollIntoView({block: 'center'}))
    await settled()
    return (await reading.boundingBox()).y
  }
  const miss = async (from, to) => {
    await context.setOffline(true)
    for (let sent = from; sent < to; sent++) await plainText(bob, roomId, `later ${sent}.`)
    await context.setOffline(false)
    await until('the newest message', () => text(`later ${to - 1}.`).count(), 20_000)
  }
  const isShown = async () => !(await page.locator('.timeline[data-opening]').count())
  // On a slow machine the newest messages are shown first.
  const isBackAt = async y => {
    const isThere = async () => Math.abs((await reading.boundingBox()).y - y) < 3
    await until('what was being read to be where it was', async () => await isShown() && await reading.count() && isThere())
    await settled()
    assert.ok(await isThere(), 'and it stays there')
  }

  const before = await read()
  await miss(0, 70)
  await isBackAt(before)
  await shot('kept')
  await new Promise(resolve => setTimeout(resolve, 1000)) // eslint-disable-line tests/no-waiting -- longer than it takes to say that something was read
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

  const again = await read()
  const answer = Promise.withResolvers()
  gate.meddle = ({path}) => (/\/messages\?/.test(path) ? {before: () => answer.promise} : undefined)
  await miss(70, 110)
  await until('the newest messages to be shown meanwhile', isShown)
  assert.equal(await reading.count(), 0)
  await onScreen(text('later 109.'))
  answer.resolve()
  await isBackAt(again)
  step('when finding the place takes long, the newest messages show first, and it still goes back')
}

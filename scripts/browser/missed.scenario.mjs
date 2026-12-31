// Opening a chat before achat has heard what came while it was closed.
import assert from 'node:assert/strict'
import {hold, openRoom, plainText, receiptsIn, until} from './fixture.mjs'

export const everyFewHours = 'where a chat opens: nothing gets lost'

export const run = async ({page, app, gate, context, alice, bob, signIn, unlock, step, shot}) => {
  const {room_id: roomId} = await alice.createRoom({name: 'Holiday', invite: [bob.getUserId()]})
  await bob.joinRoom(roomId)
  const say = async (what, many) => {
    let last
    for (let i = 0; i < many; i++) last = (await (await plainText(bob, roomId, `${what} ${i}.`)).json()).event_id
    return last
  }
  let read = await say('before', 30)
  await page.goto(app)
  await signIn()
  await unlock()

  const timeline = page.locator('.conversation .timeline')
  const line = page.locator('.unread-line')
  const text = body => timeline.getByText(body, {exact: true})
  const showsRoom = async () => await timeline.count() === 1 && await page.locator('.timeline[data-opening]').count() === 0
  const below = () => timeline.evaluate(element => element.scrollHeight - element.clientHeight - element.scrollTop)
  const isRead = async id => alice.getUserId() in ((await receiptsIn(alice, roomId))[id]?.['m.read'] ?? {})
  const isOnScreen = async row => {
    const [{y}, frame] = await Promise.all([row.boundingBox(), timeline.boundingBox()])
    return y >= frame.y && y < frame.y + frame.height
  }
  const back = () => page.getByRole('link', {name: 'Back to rooms'}).click()
  /** Before achat has heard that it's read, it opens with the line about what's new again. */
  const backOnceHeard = async () => {
    await until('achat to hear of its receipt', () => gate.heardOf(roomId, 'm.receipt').some(content => content[read]?.['m.read']?.[alice.getUserId()]))
    await back()
  }
  const readAll = async () => {
    if (await below() >= 2) await page.getByRole('button', {name: 'Go to the newest message'}).click()
    await until('it all to be read', () => isRead(read))
    await backOnceHeard()
  }
  await openRoom(page, /Holiday/)
  await until('the room to open', showsRoom)
  await readAll()

  /** Opens the room from what's stored, and only then lets the news in. */
  const missing = async (what, many, meanwhile = () => {}) => {
    const hearAgain = hold(gate, 'syncsHeld')
    read = await say(what, many)
    await page.reload()
    // Answers about keys come first. They say nothing about messages.
    const hearOfRooms = hold(gate, 'roomsHeld')
    gate.meddle = ({path, body}) => (path.includes('/sync?') && /"conn_id":"room-list"/.test(body) ? {before: () => gate.roomsHeld} : undefined)
    hearAgain()
    await openRoom(page, /Holiday/)
    await until('what’s stored', showsRoom)
    await meanwhile()
    await new Promise(resolve => setTimeout(resolve, 3000)) // eslint-disable-line tests/no-waiting -- longer than it waits for messages after an answer
    assert.equal(await text(`${what} 0.`).count() + await line.count(), 0)
    gate.meddle = null
    hearOfRooms()
    await line.waitFor()
    await text(`${what} ${many - 1}.`).waitFor()
  }

  await missing('missed', 40)
  await until('the first of them', async () => await text('missed 0.').count() && isOnScreen(line))
  assert.equal(await line.evaluate(element => element.nextElementSibling.querySelector('.text').textContent), 'missed 0.')
  await shot('missed')
  assert.ok(!await isRead(read), 'she has seen only the first of them')
  await readAll()
  step('opens with what’s stored, and goes to the first missed message once they’re in')

  await missing('few', 3)
  await until('them to be read', () => isRead(read))
  await backOnceHeard()
  step('a few that fit on the screen are read at once')

  await missing('while writing', 40, () => page.getByLabel('Message', {exact: true}).click())
  await until('the first of them', () => isOnScreen(line))
  assert.ok(await below() > 200)
  await new Promise(resolve => setTimeout(resolve, 1500)) // eslint-disable-line tests/no-waiting -- longer than it takes to say that something was read
  assert.ok(!await isRead(read), 'only the first of them were on the screen')
  await timeline.click({position: {x: 5, y: 100}})
  await readAll()
  step('the same for somebody who is writing')

  await context.setOffline(true)
  read = await say('on the train', 40) // the first still gets through, on a request that was already waiting
  await openRoom(page, /Holiday/)
  await until('what’s stored', showsRoom)
  assert.equal(await text('on the train 39.').count(), 0)
  await context.setOffline(false)
  await text('on the train 39.').waitFor()
  await line.waitFor()
  await until('the first of them', async () => await text('on the train 0.').count() && isOnScreen(line))
  assert.ok(!await isRead(read))
  step('the same after being offline')
}

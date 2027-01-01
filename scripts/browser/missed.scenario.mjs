// Opening a chat from what the browser has stored, before achat has heard what came while it was closed.
import assert from 'node:assert/strict'
import {hold, inTens, openRoom, plainText, receiptsIn, until} from './fixture.mjs'

export const everyFewHours = 'where a chat opens: nothing gets lost'

/** More than one answer of the server brings, which is twenty. */
const MISSED = 30

export const run = async ({page, app, gate, homeserver, alice, bob, signIn, unlock, step, shot}) => {
  const {room_id: roomId} = await alice.createRoom({name: 'Holiday', invite: [bob.getUserId()]})
  await bob.joinRoom(roomId)
  const write = async body => (await (await plainText(bob, roomId, body)).json()).event_id
  await inTens(20, i => write(`before ${i}.`))
  await fetch(`${homeserver}/_matrix/client/v3/rooms/${roomId}/receipt/m.read/${await write('the last from before')}`, {
    method: 'POST', headers: {Authorization: `Bearer ${alice.getAccessToken()}`}, body: '{}',
  })
  await page.goto(app)
  await signIn()
  await unlock()

  const timeline = page.locator('.conversation .timeline')
  const line = page.locator('.unread-line')
  const text = body => timeline.getByText(body, {exact: true})
  const showsRoom = async () => await timeline.count() === 1 && await page.locator('.timeline[data-opening]').count() === 0
  const isRead = async id => alice.getUserId() in ((await receiptsIn(alice, roomId))[id]?.['m.read'] ?? {})
  await openRoom(page, /Holiday/)
  await until('the room to open', showsRoom)
  assert.equal(await line.count(), 0, 'it was all read elsewhere')
  await page.getByRole('link', {name: 'Back to rooms'}).click()

  const hearAgain = hold(gate, 'syncsHeld')
  await write('missed, the first')
  await inTens(MISSED - 2, i => write(`missed ${i}.`))
  const last = await write('missed, the last')
  await page.reload()
  // Answers about keys come first. They say nothing about messages.
  const hearOfRooms = hold(gate, 'roomsHeld')
  gate.meddle = ({path, body}) => (path.includes('/sync?') && /"conn_id":"room-list"/.test(body) ? {before: () => gate.roomsHeld} : undefined)
  hearAgain()
  await openRoom(page, /Holiday/)
  await until('what’s stored', showsRoom)
  await text('the last from before').waitFor()
  await new Promise(resolve => setTimeout(resolve, 3000)) // eslint-disable-line tests/no-waiting -- longer than it waits for messages after an answer
  assert.equal(await timeline.getByText(/^missed/).count() + await line.count(), 0)
  gate.meddle = null
  hearOfRooms()
  await text('missed, the last').waitFor({state: 'attached'})
  await until('the first of them', async () => {
    if (!await line.count() || !await text('missed, the first').count()) return false
    const [{y}, frame] = await Promise.all([line.boundingBox(), timeline.boundingBox()])
    return Math.abs(y - frame.y - 60) < 3
  })
  assert.equal(await line.evaluate(element => element.nextElementSibling.querySelector('.text').textContent), 'missed, the first')
  await shot('missed')
  await new Promise(resolve => setTimeout(resolve, 1500)) // eslint-disable-line tests/no-waiting -- longer than it takes to say that something was read
  assert.ok(!await isRead(last), 'she has seen only the first of them')
  step('opens with what’s stored, and goes to the first missed message once they’re in')
}

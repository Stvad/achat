// What an extension keeps for everybody in an encrypted conversation: both see it, also after a restart, nobody's is lost
// when two change it at once, and it makes nothing unread, sends no notification and shows as no message.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {encryption, openRoom, until} from './fixture.mjs'
import {newDevice, unlockWith} from './newcomer.mjs'

const CHEERS = readFileSync('extensions/cheers.js', 'utf8')

export const run = async world => {
  const {page, app, homeserver, alice, bob, friend, friendsRecoveryKey, roomId: secret, signIn, unlock, step, shot} = world
  const {room_id: roomId} = await bob.createRoom({name: 'Workshop', preset: 'private_chat', invite: [alice.getUserId()], initial_state: [encryption]})
  await alice.joinRoom(roomId)
  const {event_id: event} = await bob.sendEvent(roomId, 'm.room.message', {msgtype: 'm.notice', body: 'Added', 'dev.achat.extension': {source: CHEERS}})
  await bob.sendStateEvent(roomId, 'dev.achat.room.extension', {event}, 'cheers')
  await page.goto(app)
  await signIn()
  await unlock()
  const {page: other, close} = await newDevice(world, friend)
  await unlockWith(other, friendsRecoveryKey)
  await other.getByRole('button', {name: 'Unlock'}).waitFor({state: 'detached'})
  const pages = [page, other]
  const shows = (on, count) => on.getByRole('button', {name: `Cheers · ${count}`, exact: false}).and(on.locator(':enabled')).filter({hasText: new RegExp(`· ${count}$`)}).waitFor()
  const press = async (on, times) => { for (let i = 0; i < times; i++) await on.getByRole('button', {name: /Cheers/}).click() }
  const isUsable = on => until('what has just come to take taps', async () => await on.locator('[data-settling]').count() === 0)

  for (const on of pages) {
    await openRoom(on, /Workshop/)
    await on.getByRole('link', {name: 'This conversation has an extension'}).click()
    await on.locator('.extensions section', {hasText: 'Cheers'}).getByRole('button', {name: 'Turn on'}).click()
    await on.getByRole('button', {name: 'Back to the conversation'}).click()
    await on.getByRole('region', {name: 'Extensions'}).waitFor({state: 'detached'})
    await shows(on, 0)
    await isUsable(on)
  }
  await press(page, 1)
  await Promise.all(pages.map(on => shows(on, 1)))
  await Promise.all([press(page, 7), press(other, 5)])
  await Promise.all(pages.map(on => shows(on, 13)))
  await shot('both')
  step('two people press at the same time, and both see all of it')

  // What the server has: nothing that says what it is, and nothing to notify anybody of.
  const ask = async (client, path) => (await fetch(`${homeserver}/_matrix/client/v3/${path}`, {headers: {Authorization: `Bearer ${client.getAccessToken()}`}})).json()
  const {chunk} = await ask(alice, `rooms/${encodeURIComponent(roomId)}/messages?dir=b&limit=50`)
  const values = chunk.filter(({content}) => content?.['m.relates_to']?.rel_type === 'm.replace')
  assert.ok(values.length >= 3 && values.length < 13, `several presses go together: ${values.length}`)
  assert.deepEqual([...new Set(values.map(({type}) => type))], ['m.room.encrypted'])
  const notified = await Promise.all([alice, bob].map(async client => (await ask(client, 'notifications?limit=50')).notifications.map(({event: {event_id: id}}) => id)))
  assert.deepEqual(values.filter(({event_id: id}) => notified.flat().includes(id)), [])
  step('the server can’t read it, and notifies nobody')

  await page.getByRole('link', {name: 'Back to rooms'}).click()
  await bob.sendTextMessage(secret, 'this is newer')
  const rowsAre = async () => (await page.locator('.room-name').allInnerTexts()).filter(name => /Workshop|Secret plans/.test(name)).join()
  await until('the other chat to be first', async () => /^Secret plans/.test(await rowsAre()))
  await press(other, 2)
  await shows(other, 15)
  await until('it to be sent', async () => (await ask(alice, `rooms/${encodeURIComponent(roomId)}/messages?dir=b&limit=50`)).chunk.filter(({content}) => content?.['m.relates_to']?.rel_type === 'm.replace').length > values.length)
  assert.match(await rowsAre(), /^Secret plans/)
  await bob.sendTextMessage(roomId, 'a message after it')
  const row = page.getByRole('link', {name: /Workshop/})
  await row.getByLabel('1 unread').waitFor()
  await row.getByText('a message after it').waitFor()
  await openRoom(page, /Workshop/)
  await shows(page, 15)
  step('it makes nothing unread, and is up to date on coming back')

  await page.reload()
  await shows(page, 15)
  assert.equal(await page.locator('.message', {hasText: /cheers\/count/}).count(), 0)
  await shot('after-reload')
  step('it’s still there after a restart')
  await close()
}

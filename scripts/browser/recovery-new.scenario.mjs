// Someone who has only ever used achat sets up recovery, and gets their messages back on a new device.
import assert from 'node:assert/strict'
import {device, deviceIdOf, encryption, inConversation, openRoom, openSettings, post, until, untilHeard, untilKnowsDevice} from './fixture.mjs'
import {confirmSaved, isUnlocked, newDevice, register, seesAsVerified, openRecovery, shownKey, unlockWith} from './newcomer.mjs'

/** Everything the page has stored, as text. Bytes are read as Latin-1, so a key among them still shows. */
const stored = page => page.evaluate(async () => {
  const texts = [JSON.stringify(localStorage), JSON.stringify(sessionStorage), location.href]
  const read = value => {
    if (value instanceof ArrayBuffer) value = new Uint8Array(value)
    if (ArrayBuffer.isView(value)) return new TextDecoder('latin1').decode(value)
    if (Array.isArray(value) && value.every(item => typeof item === 'number')) return String.fromCharCode(...value.slice(0, 100_000))
    if (value && typeof value === 'object') return Object.values(value).map(read).join('\n')
    return String(value)
  }
  for (const {name} of await indexedDB.databases()) {
    const db = await new Promise((resolve, reject) => Object.assign(indexedDB.open(name), {onsuccess: event => resolve(event.target.result), onerror: reject}))
    for (const store of db.objectStoreNames) {
      const all = await new Promise((resolve, reject) => Object.assign(db.transaction(store).objectStore(store).getAll(), {onsuccess: event => resolve(event.target.result), onerror: reject}))
      texts.push(...all.map(read))
    }
    db.close()
  }
  return texts.join('\n')
})

export const run = async world => {
  const {homeserver, gate, alice, bob, step, shot} = world
  const {user, id} = await register(homeserver, `carol-of-${alice.getUserIdLocalpart()}`)
  const sent = []
  gate.meddle = ({path, body}) => void sent.push(path, body)
  const first = await newDevice(world, user)
  const {page, kept} = first
  const picture = label => shot(label, page)
  await page.getByText('If you lose this device, you lose your messages').waitFor()
  await picture('banner')
  const {room_id: roomId} = await bob.createRoom({name: 'Old times', invite: [id], initial_state: [encryption]})
  assert.equal((await post(`${homeserver}/_matrix/client/v3/join/${encodeURIComponent(roomId)}`, first.token)).status, 200)
  await until('Bob to see her', () => bob.getRoom(roomId)?.getJoinedMemberCount() === 2)
  await untilKnowsDevice(bob, id, await deviceIdOf(homeserver, first.token))
  await bob.sendTextMessage(roomId, 'written before there was a key')
  await page.getByRole('link', {name: /Old times/}).click()
  await inConversation(page, 'written before there was a key').waitFor()
  await page.getByRole('link', {name: 'Back to rooms'}).click()
  step('a new account is offered a recovery key')

  await page.getByRole('button', {name: 'Later'}).click()
  await page.reload()
  await page.getByRole('link', {name: 'Settings', exact: true}).waitFor()
  await openRecovery(page, 'Recovery is off.')
  assert.equal(await page.getByText('you lose your messages').count(), 0, '“Later” must last')
  await page.getByRole('button', {name: 'Make my recovery key'}).waitFor()
  await picture('offer')
  await page.getByRole('button', {name: 'Make my recovery key'}).click()
  await page.getByText('Save your recovery key').waitFor()
  const lostKey = await shownKey(page)
  await page.getByRole('link', {name: 'Back to rooms'}).click()
  await page.getByText('Your recovery key isn’t saved yet.').waitFor()
  await page.reload()
  await page.getByRole('link', {name: 'Save one'}).click()
  await page.getByRole('button', {name: 'Make a new one'}).click()
  await page.getByText('Save your recovery key').waitFor()
  const key = await shownKey(page)
  assert.notEqual(key, lostKey)
  await picture('key')
  const whileShown = await stored(page)
  step('leaving before the key is saved leads to a new one')

  assert.deepEqual([kept.copied, kept.managed, kept.saved], [[], [], []], 'the key must go nowhere without a tap')
  await page.getByRole('button', {name: 'Copy'}).click()
  await page.getByText('Copied.').waitFor()
  await page.getByRole('button', {name: 'Password manager'}).click()
  await page.getByRole('button', {name: 'Save as a file'}).click()
  await until('the file', () => kept.saved.length)
  await page.getByText(/Look for “achat recovery key .* in your downloads/).waitFor()
  assert.deepEqual([kept.copied, kept.managed.map(JSON.parse)], [[key], [{id: `Recovery key for ${id}`, password: key}]])
  assert.ok(kept.saved[0].includes(key) && kept.saved[0].includes(id))
  await page.getByRole('button', {name: 'I saved it'}).click()
  await page.getByLabel(/last 4 characters/).fill('0000')
  await page.getByRole('button', {name: 'Done'}).click()
  await page.getByText('That isn’t how your key ends').waitFor()
  await picture('check')
  await page.getByRole('button', {name: 'Show the key again'}).click()
  await confirmSaved(page, key)
  await picture('done')
  await page.getByRole('link', {name: 'Done'}).click()
  await isUnlocked(page)
  await openSettings(page)
  await picture('settings')
  await page.getByRole('link', {name: 'Back to rooms'}).click()
  step('the key can be saved in three ways, and has to be shown to be saved')

  const keeps = await stored(page)
  const everywhere = {'the page’s storage': keeps, 'it while the key is on the screen': whileShown, 'what went to the server': sent.join('\n'), 'the console': kept.logged.join('\n')}
  for (const [place, text] of Object.entries(everywhere))
    for (const made of [key, lostKey]) assert.ok(!text.includes(made) && !text.includes(made.replaceAll(' ', '')), `the key must not be in ${place}`)
  assert.ok(sent.length > 20 && keeps.includes(id), 'or this looks in the wrong places')
  step('the key is in no request, log, address or storage')

  const achat = await deviceIdOf(homeserver, first.token)
  const other = await device(homeserver, user)
  await untilHeard(other, 'her other app to see achat as verified', () => seesAsVerified(other, id, achat))
  await untilHeard(bob, 'Bob’s app to see it too', () => seesAsVerified(bob, id, achat))
  other.stopClient()
  step('other apps see this device as verified')

  await first.close() // the phone is lost
  const second = await newDevice(world, user)
  await openRoom(second.page, /Old times/)
  await second.page.getByText('Can’t decrypt this yet').waitFor()
  await second.page.getByRole('link', {name: 'Back to rooms'}).click()
  await unlockWith(second.page, lostKey)
  await second.page.getByText('doesn’t match this account').waitFor()
  await second.page.getByLabel('Recovery key or passphrase').fill(key)
  await second.page.getByRole('button', {name: 'Unlock'}).click()
  await isUnlocked(second.page)
  await openRoom(second.page, /Old times/)
  await inConversation(second.page, 'written before there was a key').waitFor()
  await second.close()
  step('on a new device the key brings back the messages')
}

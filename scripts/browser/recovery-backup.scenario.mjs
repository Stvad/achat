// A backup that the recovery key doesn't open: because another app made a new one and didn't store its key,
// or only because a request failed. It may hold the only copy of some keys, so nothing may delete it, and
// nothing but the person may decide on a new one.
import assert from 'node:assert/strict'
import {inConversation, openRoom, post, until} from './fixture.mjs'
import {isUnlocked, newDevice, unlockWith} from './newcomer.mjs'

const FOREIGN = {algorithm: 'm.megolm_backup.v1.curve25519-aes-sha2', auth_data: {public_key: 'hSDwCYkwp1R0i33ctD73Wg2/Og0mOBr066SpjqqbTmo', signatures: {}}}

export const run = async world => {
  const {homeserver, gate, me, alice, bob, roomId, recoveryKey, step, shot} = world
  const token = alice.getAccessToken()
  const backups = `${homeserver}/_matrix/client/v3/room_keys/version`
  const ask = (path = '', method = 'GET') => fetch(backups + path, {method, headers: {Authorization: `Bearer ${token}`}})
  const current = async () => (await (await ask()).json()).version
  const keyOfFirst = Buffer.from(await alice.getCrypto().getSessionBackupPrivateKey()).toString('base64').replace(/=+$/, '')
  const {auth_data: {public_key: nameOfFirst}} = await (await ask()).json()
  const has = async version => (await ask(`/${version}`)).ok

  const deleted = []
  let isFailing = true
  gate.meddle = ({method, path}) => {
    if (method === 'DELETE' && /\/room_keys\//.test(path)) deleted.push(path)
    if (isFailing && method === 'GET' && /account_data\/m\.megolm_backup\.v1/.test(path)) return {status: 502, json: {}}
  }
  const first = await current()

  const phone = await newDevice(world, me)
  await unlockWith(phone.page, recoveryKey)
  await phone.page.getByText('Check your connection and try again').waitFor()
  assert.deepEqual([deleted, await current()], [[], first], 'a request that failed must change nothing')
  assert.equal(await phone.page.getByRole('button', {name: 'Make a new backup'}).count(), 0, 'and it says nothing about the backup')
  isFailing = false
  await phone.page.getByRole('button', {name: 'Unlock'}).click()
  await isUnlocked(phone.page)
  await openRoom(phone.page, /Secret plans/)
  await inConversation(phone.page, 'written before achat existed').waitFor()
  assert.deepEqual([deleted, await current()], [[], first])
  await phone.close()
  step('a request that fails while unlocking costs nothing, and the next try opens the backup')

  const {version: second} = await (await post(backups, token, FOREIGN)).json()
  const tablet = await newDevice(world, me)
  await unlockWith(tablet.page, recoveryKey)
  await tablet.page.getByText('it doesn’t open the backup of your messages').waitFor()
  await shot('question', tablet.page)
  await tablet.page.getByRole('region', {name: 'Backup'}).getByRole('button', {name: 'Not now'}).click()
  await tablet.page.getByRole('button', {name: 'Unlock'}).waitFor()
  await bob.sendTextMessage(roomId, 'written after that')
  await openRoom(tablet.page, /Secret plans/)
  await inConversation(tablet.page, 'written after that').waitFor()
  await tablet.page.getByRole('link', {name: 'Back to rooms'}).click()
  await tablet.page.reload()
  assert.deepEqual([deleted, await current(), await has(first)], [[], second, true], 'not choosing must change nothing')
  step('a backup made by another app stays as it is, unless they choose a new one')

  await unlockWith(tablet.page, recoveryKey)
  await tablet.page.getByRole('button', {name: 'Make a new backup'}).click()
  await isUnlocked(tablet.page)
  const third = await current()
  assert.ok(![first, second].includes(third))
  assert.deepEqual([deleted, await has(first), await has(second)], [[], true, true], 'the old ones must stay on the server')
  assert.equal(await alice.secretStorage.get(`dev.achat.old_backup.${nameOfFirst}`), keyOfFirst, 'the recovery key opened the first one, so it must still lead there')
  await until('the new backup to have keys', async () => (await (await ask()).json()).count > 0) // at once, not with the next sync
  await tablet.page.goto('about:blank') // or the laptop could get them from there
  const laptop = await newDevice(world, me)
  await unlockWith(laptop.page, recoveryKey)
  await isUnlocked(laptop.page)
  await openRoom(laptop.page, /Secret plans/)
  await inConversation(laptop.page, 'written after that').waitFor()
  await laptop.close()
  step('a new backup opens with the same recovery key, and the old ones and their keys stay')

  await fetch(`${homeserver}/_matrix/client/v3/user/${encodeURIComponent(alice.getUserId())}/account_data/m.key_backup`,
    {method: 'PUT', headers: {Authorization: `Bearer ${token}`}, body: JSON.stringify({enabled: false})})
  const desktop = await newDevice(world, me)
  await unlockWith(desktop.page, recoveryKey)
  await desktop.page.getByText('another app turned off the backup').waitFor()
  await desktop.page.getByRole('button', {name: 'Turn it on'}).click()
  await isUnlocked(desktop.page)
  await desktop.page.reload()
  await isUnlocked(desktop.page)
  assert.deepEqual([deleted, await current()], [[], third])
  await desktop.close()
  step('a backup that another app turned off can be turned on again')

  await tablet.page.goto(world.app)
  await isUnlocked(tablet.page)
  for (let version = third; version; version = await current()) await ask(`/${version}`, 'DELETE')
  await tablet.page.reload()
  await tablet.page.getByText('it can’t open the backup of your messages').waitFor()
  await unlockWith(tablet.page, recoveryKey)
  await tablet.page.getByText('your account has no backup').waitFor()
  await shot('none', tablet.page)
  await tablet.page.getByRole('button', {name: 'Make a new backup'}).click()
  await isUnlocked(tablet.page)
  assert.ok(await current())
  await tablet.close()
  step('a backup that another app deleted is noticed at the next start, and can be made again')
}

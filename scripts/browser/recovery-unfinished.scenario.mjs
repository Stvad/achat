// A set-up that stopped in the middle must not be a dead end.
import assert from 'node:assert/strict'
import {device, PASSWORD, until} from './fixture.mjs'
import {confirmSaved, isUnlocked, isUpload, keysOnServer, makeKey, newDevice, openSetUp, register, openRecovery, shownKey, unlockWith} from './newcomer.mjs'

export const everyFewHours = 'that one can go on from wherever it stopped has tests with the real engine (recoveryUnfinished.test.ts) and random ones (recovery.fuzz.test.ts)'

const givePassword = async page => {
  await page.getByLabel('Your account’s password').fill(PASSWORD)
  await page.getByRole('button', {name: 'Delete the old keys'}).click()
}

export const run = async world => {
  const {homeserver, gate, alice, step, shot} = world
  const person = name => register(homeserver, `${name}-of-${alice.getUserIdLocalpart()}`)

  // It stops half-way, after the identity was made.
  const fay = await person('fay')
  const first = await newDevice(world, fay.user)
  await openSetUp(first.page)
  gate.meddle = ({method, path}) => method === 'POST' && /\/room_keys\/version/.test(path) && {status: 500}
  await makeKey(first.page)
  await first.page.getByRole('alert').waitFor()
  const {identity} = await keysOnServer(homeserver, fay.id, first.token)
  assert.ok(identity)
  gate.meddle = null
  await makeKey(first.page)
  const finished = await shownKey(first.page)
  await confirmSaved(first.page, finished)
  assert.equal((await keysOnServer(homeserver, fay.id, first.token)).identity, identity)
  step('finishes with the same identity what stopped half-way')

  // Another app turns the backup off, which deletes it.
  const other = await device(homeserver, fay.user)
  await other.getCrypto().disableKeyStorage()
  other.stopClient()
  await first.page.getByRole('link', {name: 'Done'}).click()
  await openRecovery(first.page)
  // Which one it shows depends on how much of this the engine has heard.
  await first.page.getByRole('button', {name: /^Make (my|a new) recovery key$/}).click()
  await confirmSaved(first.page, await shownKey(first.page))
  const again = await keysOnServer(homeserver, fay.id, first.token)
  assert.ok(again.identity === identity && again.backup)
  await first.close()
  step('sets it up again after another app turned it off')

  // The server took the keys, but its answer never arrives, so nobody has them.
  const gil = await person('gil')
  const second = await newDevice(world, gil.user)
  const {page} = second
  await openSetUp(page)
  gate.meddle = request => isUpload(request) && 'lose'
  await makeKey(page)
  await page.getByText('Your keys aren’t here').waitFor()
  gate.meddle = null
  const orphan = await keysOnServer(homeserver, gil.id, second.token)
  assert.ok(orphan.identity)
  await shot('stranded', page)
  await page.getByRole('button', {name: 'I can’t get my keys back'}).click()
  await shot('start-over', page)
  await page.getByRole('button', {name: 'Start over'}).click()
  await page.getByLabel('Your account’s password').fill('wrong')
  await page.getByRole('button', {name: 'Delete the old keys'}).click()
  await page.getByText('That password isn’t right').waitFor()
  assert.deepEqual(await keysOnServer(homeserver, gil.id, second.token), orphan)
  // The engine asks for the account's keys because of a new device, and the answer, which still has the old ones, comes once it has made new ones.
  let [letThrough, isHeld] = [null, false]
  const newKeysMade = new Promise(resolve => { letThrough = resolve })
  gate.meddle = ({path}) => {
    if (/\/keys\/signatures\/upload/.test(path)) letThrough()
    if (isHeld || !/\/keys\/query/.test(path)) return
    isHeld = true
    return {before: () => newKeysMade}
  }
  const beside = await device(homeserver, gil.user)
  beside.stopClient()
  await until('achat to ask for the keys', () => isHeld)
  await givePassword(page)
  const key = await shownKey(page)
  gate.meddle = null
  await confirmSaved(page, key)
  assert.notEqual((await keysOnServer(homeserver, gil.id, second.token)).identity, orphan.identity)
  await second.close()
  const fresh = await newDevice(world, gil.user)
  await unlockWith(fresh.page, key)
  await isUnlocked(fresh.page)
  await fresh.close()
  step('gets out of a set-up that nobody has the keys of, by starting over')

  // Two of her devices upload at the same moment. The server can then accept both, and the last one counts.
  const hal = await person('hal')
  const pair = [await newDevice(world, hal.user), await newDevice(world, hal.user)]
  for (const each of pair) await openSetUp(each.page)
  let release
  const both = new Promise(resolve => { release = resolve })
  let arrived = 0
  gate.meddle = async request => {
    if (!isUpload(request)) return
    if (++arrived === 2) release()
    await both
  }
  await Promise.all(pair.map(each => makeKey(each.page)))
  const saved = await Promise.all(pair.map(async each => {
    const title = each.page.getByText('Save your recovery key')
    await title.or(each.page.getByRole('alert')).first().waitFor()
    if (!await title.count()) return null
    const made = await shownKey(each.page)
    await each.page.getByRole('button', {name: 'I saved it'}).click()
    await each.page.getByLabel(/last 4 characters/).fill(made.slice(-4))
    await each.page.getByRole('button', {name: 'Done'}).click()
    const good = each.page.getByText('You’re all set')
    await good.or(each.page.getByRole('alert')).first().waitFor()
    return await good.count() ? made : null
  }))
  gate.meddle = null
  assert.equal(arrived, 2, 'both must have asked, or this tests nothing')
  const accepted = saved.filter(Boolean)
  assert.ok(accepted.length < 2, 'only one key can be the account’s')
  if (!accepted.length) {
    // Both are told so, and one of them starts over.
    const {page: last} = pair[0]
    await last.getByRole('link', {name: 'Back to rooms'}).click()
    await openRecovery(last)
    const [another, lost, key] = [last.getByRole('button', {name: 'Make a new one'}), last.getByRole('button', {name: 'I can’t get my keys back'}), last.getByLabel('Recovery key', {exact: true})]
    await another.or(lost).first().waitFor()
    if (!await lost.count()) {
      await another.click()
      await key.or(lost).first().waitFor()
    }
    if (!await key.count()) {
      await lost.click()
      await last.getByRole('button', {name: 'Start over'}).click()
      const password = last.getByLabel('Your account’s password')
      await password.or(key).first().waitFor()
      if (await password.count()) await givePassword(last)
    }
    await confirmSaved(last, await shownKey(last))
  }
  for (const each of pair) await each.close()
  step(`two devices at the same moment: ${accepted.length ? 'one got a key, and it works' : 'neither got a key, and starting over helps'}`)
}

// A set-up that stopped in the middle must not be a dead end.
import assert from 'node:assert/strict'
import {PASSWORD} from './fixture.mjs'
import {confirmSaved, isUnlocked, keysOnServer, newDevice, register, shownKey, unlockWith} from './newcomer.mjs'

const isUpload = ({method, path}) => method === 'POST' && /\/keys\/device_signing\/upload/.test(path)
const make = page => page.getByRole('button', {name: 'Make my recovery key'}).click()
const openSetUp = page => page.getByRole('link', {name: 'Set it up'}).click()

const givePassword = async page => {
  await page.getByLabel('Your account’s password').fill(PASSWORD)
  await page.getByRole('button', {name: 'Delete the old keys'}).click()
}
const startOver = async page => {
  await page.getByRole('button', {name: 'I can’t get my keys back'}).click()
  await page.getByRole('button', {name: 'Start over'}).click()
  await givePassword(page)
}

export const run = async world => {
  const {homeserver, gate, browserName, step, shot} = world
  const person = name => register(homeserver, `${name}-${browserName}`)

  // It stops half-way, after the identity was made.
  const fay = await person('fay')
  const first = await newDevice(world, fay.user)
  await openSetUp(first.page)
  gate.meddle = ({method, path}) => method === 'POST' && /\/room_keys\/version/.test(path) && {status: 500}
  await make(first.page)
  await first.page.getByRole('alert').waitFor()
  const {identity} = await keysOnServer(homeserver, fay.id, first.token)
  assert.ok(identity)
  gate.meddle = null
  await make(first.page)
  const finished = await shownKey(first.page)
  await confirmSaved(first.page, finished)
  assert.equal((await keysOnServer(homeserver, fay.id, first.token)).identity, identity)
  await first.close()
  step('finishes with the same identity what stopped half-way')

  // The server took the keys, but its answer never arrives, so nobody has them.
  const gil = await person('gil')
  const second = await newDevice(world, gil.user)
  const {page} = second
  await openSetUp(page)
  gate.meddle = request => isUpload(request) && 'lose'
  await make(page)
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
  await givePassword(page)
  const key = await shownKey(page)
  await confirmSaved(page, key)
  assert.notEqual((await keysOnServer(homeserver, gil.id, second.token)).identity, orphan.identity)
  await second.close()
  const again = await newDevice(world, gil.user)
  await unlockWith(again.page, key)
  await isUnlocked(again.page)
  await again.close()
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
  await Promise.all(pair.map(each => make(each.page)))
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
  for (const each of pair) await each.close()
  const later = await newDevice(world, hal.user)
  for (const made of accepted) {
    await unlockWith(later.page, made)
    await isUnlocked(later.page)
  }
  if (!accepted.length) {
    await later.page.getByRole('link', {name: /What to do|Lost it/}).first().click()
    await startOver(later.page)
    await confirmSaved(later.page, await shownKey(later.page))
  }
  await later.close()
  step(`two devices at the same moment: ${accepted.length ? 'one got a key, and it works' : 'neither got a key, and starting over helps'}`)
}

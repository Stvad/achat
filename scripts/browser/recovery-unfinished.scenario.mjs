// A set-up that stopped in the middle must not be a dead end.
import assert from 'node:assert/strict'
import {PASSWORD} from './fixture.mjs'
import {confirmSaved, isUnlocked, keysOnServer, newDevice, register, shownKey, unlockWith} from './newcomer.mjs'

const isUpload = ({method, path}) => method === 'POST' && /\/keys\/device_signing\/upload/.test(path)
const make = page => page.getByRole('button', {name: 'Make my recovery key'}).click()
const openSetUp = page => page.getByRole('link', {name: 'Set it up'}).click()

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
  await page.getByRole('button', {name: 'I’ve lost everything else'}).click()
  await shot('start-over', page)
  await page.getByRole('button', {name: 'Start over'}).click()
  await page.getByLabel('Your account’s password').fill('wrong')
  await page.getByRole('button', {name: 'Delete the old keys'}).click()
  await page.getByText('That password isn’t right').waitFor()
  assert.deepEqual(await keysOnServer(homeserver, gil.id, second.token), orphan)
  await page.getByLabel('Your account’s password').fill(PASSWORD)
  await page.getByRole('button', {name: 'Delete the old keys'}).click()
  const key = await shownKey(page)
  await confirmSaved(page, key)
  assert.notEqual((await keysOnServer(homeserver, gil.id, second.token)).identity, orphan.identity)
  await second.close()
  const again = await newDevice(world, gil.user)
  await unlockWith(again.page, key)
  await isUnlocked(again.page)
  await again.close()
  step('gets out of a set-up that nobody has the keys of, by starting over')
}

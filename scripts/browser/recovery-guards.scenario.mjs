// The keys an account has must survive whatever the server and other devices do meanwhile.
import assert from 'node:assert/strict'
import {setUpRecovery} from './fixture.mjs'
import {device, isUnlocked, keysOnServer, newDevice, register, unlockWith} from './newcomer.mjs'

const isUpload = ({method, path}) => method === 'POST' && /\/keys\/device_signing\/upload/.test(path)
const make = page => page.getByRole('button', {name: 'Make my recovery key'}).click()
const openSetUp = async page => {
  await page.getByRole('link', {name: 'Set it up'}).click()
  await page.getByRole('button', {name: 'Make my recovery key'}).waitFor()
}

/** Each on an account and a gate rule of its own, one after another, because they share the gate. */
export const run = async world => {
  const {homeserver, gate, browserName, step} = world
  const person = name => register(homeserver, `${name}-${browserName}`)

  // The server can't say whether there are keys.
  const dan = await person('dan')
  const first = await newDevice(world, dan.user)
  await openSetUp(first.page)
  let uploads = 0
  for (const unclear of [/\/room_keys\/version/, /m\.secret_storage\.default_key/, /\/keys\/query/]) {
    gate.meddle = request => {
      if (isUpload(request)) uploads++
      return unclear.test(request.path) && {status: 500}
    }
    await make(first.page)
    await first.page.getByRole('alert').waitFor()
  }
  assert.equal(uploads, 0, 'without an answer nothing may be made')
  assert.deepEqual(await keysOnServer(homeserver, dan.id, first.token), {identity: undefined, backup: undefined, recoveryKey: undefined})
  step('makes nothing while the server can’t say what the account has')

  // Another app sets everything up while this one hears nothing.
  let release
  const deaf = new Promise(resolve => { release = resolve })
  gate.meddle = async request => {
    if (isUpload(request)) uploads++
    if (/\/sync/.test(request.path)) await deaf
  }
  const element = await device(homeserver, dan.user)
  const elementKey = await setUpRecovery(element, dan.user)
  const theirs = await keysOnServer(homeserver, dan.id, first.token)
  await make(first.page)
  await first.page.getByText('already has encryption keys').waitFor()
  assert.equal(uploads, 0)
  assert.deepEqual(await keysOnServer(homeserver, dan.id, first.token), theirs)
  release()
  gate.meddle = null
  await first.page.getByRole('link', {name: 'Back to rooms'}).click()
  await unlockWith(first.page, elementKey)
  await isUnlocked(first.page)
  element.stopClient()
  await first.close()
  step('leaves keys alone that another app made, and takes that app’s recovery key')

  // Another app does it between our look and our upload.
  const eve = await person('eve')
  const second = await newDevice(world, eve.user)
  await openSetUp(second.page)
  let between
  gate.meddle = async request => {
    if (!isUpload(request) || between) return
    const app = await device(homeserver, eve.user)
    const key = await setUpRecovery(app, eve.user)
    app.stopClient()
    between = {key, keys: await keysOnServer(homeserver, eve.id, second.token)}
  }
  await make(second.page)
  await second.page.getByText('already has encryption keys').waitFor()
  assert.deepEqual(await keysOnServer(homeserver, eve.id, second.token), between.keys)
  gate.meddle = null
  await second.page.getByRole('link', {name: 'Back to rooms'}).click()
  await unlockWith(second.page, between.key)
  await isUnlocked(second.page)
  await second.close()
  step('leaves keys alone that appeared at the last moment')
}

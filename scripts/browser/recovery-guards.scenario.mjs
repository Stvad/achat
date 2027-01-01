// The keys an account has must survive whatever the server and other devices do meanwhile.
import assert from 'node:assert/strict'
import {device, hearNothing, PASSWORD, setUpRecovery} from './fixture.mjs'
import {isUnlocked, isUpload, keysOnServer, makeKey, newDevice, openRecovery, openSetUp, register, unlockWith} from './newcomer.mjs'

export const everyFewHours = 'that keys made elsewhere are left alone has tests with the real engine (recoveryGuards.test.ts) and random ones (recovery.fuzz.test.ts)'

/** Each on an account and a gate rule of its own, one after another, because they share the gate. */
export const run = async world => {
  const {homeserver, gate, alice, step} = world
  const person = name => register(homeserver, `${name}-of-${alice.getUserIdLocalpart()}`)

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
    await makeKey(first.page)
    await first.page.getByRole('alert').waitFor()
  }
  assert.equal(uploads, 0, 'without an answer nothing may be made')
  assert.deepEqual(await keysOnServer(homeserver, dan.id, first.token), {identity: undefined, backup: undefined, recoveryKey: undefined})
  step('makes nothing while the server can’t say what the account has')

  // Another app sets everything up while this one hears nothing.
  gate.meddle = request => void (isUpload(request) && uploads++)
  let hearAgain = await hearNothing(gate)
  const element = await device(homeserver, dan.user)
  const elementKey = await setUpRecovery(element, dan.user)
  const theirs = await keysOnServer(homeserver, dan.id, first.token)
  await makeKey(first.page)
  await first.page.getByText('already has encryption keys').waitFor()
  assert.equal(uploads, 0)
  assert.deepEqual(await keysOnServer(homeserver, dan.id, first.token), theirs)
  hearAgain()
  await first.page.getByRole('link', {name: 'Back to rooms'}).click()
  await unlockWith(first.page, elementKey)
  await isUnlocked(first.page)
  step('leaves keys alone that another app made, and takes that app’s recovery key')

  // Another app replaces only the identity, so the backup doesn't give it away.
  await openRecovery(first.page)
  await first.page.getByRole('button', {name: 'Make a new recovery key'}).waitFor()
  hearAgain = await hearNothing(gate)
  await element.getCrypto().bootstrapCrossSigning({
    setupNewCrossSigning: true,
    authUploadDeviceSigningKeys: request => request({type: 'm.login.password', identifier: {type: 'm.id.user', user: dan.user}, password: PASSWORD}),
  })
  const replaced = await keysOnServer(homeserver, dan.id, first.token)
  assert.ok(replaced.identity !== theirs.identity && replaced.backup === theirs.backup)
  await first.page.getByRole('button', {name: 'Make a new recovery key'}).click()
  await first.page.getByText('doesn’t have all of your account’s keys').waitFor()
  assert.deepEqual(await keysOnServer(homeserver, dan.id, first.token), replaced)
  hearAgain()
  gate.meddle = null
  element.stopClient()
  await first.close()
  step('makes no recovery key for an identity that was replaced elsewhere')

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
  await makeKey(second.page)
  await second.page.getByText('already has encryption keys').waitFor()
  assert.deepEqual(await keysOnServer(homeserver, eve.id, second.token), between.keys)
  gate.meddle = null
  await second.page.getByRole('link', {name: 'Back to rooms'}).click()
  await unlockWith(second.page, between.key)
  await isUnlocked(second.page)
  await second.close()
  step('leaves keys alone that appeared at the last moment')
}

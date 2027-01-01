// Where the account is signed in, and how to sign a device out. The test server has no page of its
// own for that, as matrix.org has, so its address and the page are faked. The signing out is real.
import assert from 'node:assert/strict'
import {isBesideRooms, openSettings, PASSWORD, post, until} from './fixture.mjs'

export const everyFewHours = 'what it says about each device, and that achat itself signs none out, has fast tests (engine-tests/devices.test.ts, YourDevices.test.tsx)'

const PAGE = 'https://account.test/me/'
const METADATA = {
  issuer: 'https://account.test/', authorization_endpoint: 'https://account.test/authorize', token_endpoint: 'https://account.test/token',
  revocation_endpoint: 'https://account.test/revoke', registration_endpoint: 'https://account.test/register', response_types_supported: ['code'],
  response_modes_supported: ['query', 'fragment'], grant_types_supported: ['authorization_code', 'refresh_token'], code_challenge_methods_supported: ['S256'],
  account_management_uri: PAGE, account_management_actions_supported: ['org.matrix.devices_list', 'org.matrix.device_delete'],
}

export const prepare = context => context.route('https://account.test/**', route => route.fulfill({contentType: 'text/html', body: '<h1>Your account</h1>'}))

export const run = async ({page, context, app, gate, homeserver, me, alice, signIn, unlock, step, shot}) => {
  const signInAs = async name => (await post(`${homeserver}/_matrix/client/v3/login`, null, {
    type: 'm.login.password', identifier: {type: 'm.id.user', user: me}, password: PASSWORD, initial_device_display_name: name})).json()
  const {device_id: oldPhone} = await signInAs('Old phone')
  const asked = []
  let hasPage = false
  gate.meddle = ({method, path}) => {
    asked.push(`${method} ${path}`)
    return hasPage && /\/auth_metadata/.test(path) ? {status: 200, json: METADATA} : undefined
  }
  await page.goto(app)
  await signIn()

  const back = settings => settings.getByRole('link', {name: 'Back to rooms'}).click()
  const open = async () => (await openSettings(page)).getByRole('region', {name: 'Your devices'})
  let devices = await open()
  const row = name => devices.getByRole('listitem').filter({hasText: name})
  await row('This device').getByText('Not verified').waitFor()
  assert.equal(await row('Old phone').getByText('Not verified').count(), 0, 'a device that isn’t verified can’t tell about others')
  await devices.getByText('may hold the only copy of some keys').waitFor()
  await devices.getByText('Another app, such as Element').waitFor()
  assert.equal(await devices.getByRole('button', {name: /^Sign out/}).count(), 0)
  step('it shows where the account is signed in, and leads to recovery and to another app when the server has no page')

  hasPage = true
  await back(page)
  devices = await open()
  await devices.getByText('may hold the only copy of some keys').waitFor()
  await devices.getByText('Is a phone lost or stolen?').waitFor()
  assert.equal(await devices.getByRole('button', {name: /^Sign out/}).count(), 0)
  assert.equal(await devices.getByRole('link', {name: 'account.test'}).getAttribute('href'), `${PAGE}?action=org.matrix.devices_list`)
  await shot('locked')
  await devices.getByRole('link', {name: 'get recovery working'}).click()
  await page.getByRole('heading', {name: 'Enter your recovery key'}).waitFor()
  await back(page)
  step('without the account’s keys it signs nobody out, but shows the way for a stolen phone')

  await unlock()
  devices = await open()
  await row('Old phone').getByText('Not verified').waitFor()
  assert.equal(await row('This device').getByText('Not verified').count(), 0)
  await devices.getByRole('button', {name: 'Sign out Old phone'}).waitFor()
  assert.equal(await row('This device').getByRole('button').count(), 0)
  await shot('unlocked')
  await row('Old phone').getByRole('button', {name: 'Sign out'}).click()
  await row('Old phone').getByText('will be lost').waitFor()
  await shot('asked')
  await page.setViewportSize({width: 1280, height: 800})
  await isBesideRooms(page, 'Settings')
  await shot('wide')
  await page.emulateMedia({colorScheme: 'dark'})
  await shot('wide-dark')
  await page.emulateMedia({colorScheme: null})
  await page.setViewportSize({width: 390, height: 844})
  const [opened] = await Promise.all([context.waitForEvent('page'), row('Old phone').getByRole('link', {name: 'Go on at account.test'}).click()])
  await opened.waitForURL(`${PAGE}?action=org.matrix.device_delete&device_id=${oldPhone}`)
  assert.equal(await row('Old phone').count(), 1)

  const remove = auth => post(`${homeserver}/_matrix/client/v3/delete_devices`, alice.getAccessToken(), {devices: [oldPhone], auth})
  const {session} = await (await remove()).json()
  assert.equal((await remove({type: 'm.login.password', identifier: {type: 'm.id.user', user: me}, password: PASSWORD, session})).status, 200)
  await opened.close()
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
  await row('Old phone').waitFor({state: 'detached'})
  assert.equal(await devices.getByRole('listitem').count(), 2, 'the others are still there')
  step('signing one out happens on the server’s page, and coming back shows it')

  assert.deepEqual(asked.filter(request => /^DELETE|delete_devices|\/logout/.test(request)), [], 'achat itself must sign nobody out')
  await until('it to still work', async () => (await alice.whoami()).device_id === alice.getDeviceId())
}

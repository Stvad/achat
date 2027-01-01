// Comparing emoji gives a device everything but the backup: the other device has no key that opens it.
import assert from 'node:assert/strict'
import {CryptoEvent} from 'matrix-js-sdk/lib/crypto-api/index.js'
import {post, until, untilHeard} from './fixture.mjs'
import {askOtherDevices, emojiOn, FOREIGN_BACKUP, openRecovery} from './newcomer.mjs'

export const everyFewHours = 'that it says so has fast tests (comparing-devices.test.ts, RecoveryScreen.test.tsx, UnlockForm.test.tsx)'

const SAYS = 'This device isn’t connected to the backup of your messages.'

export const run = async world => {
  const {page, app, alice, homeserver, signIn, step, shot} = world
  const asked = []
  alice.on(CryptoEvent.VerificationRequestReceived, request => asked.push(request))
  await post(`${homeserver}/_matrix/client/v3/room_keys/version`, alice.getAccessToken(), FOREIGN_BACKUP)
  await page.goto(app)
  await signIn()

  await askOtherDevices(page)
  const request = await untilHeard(alice, 'the other device to be asked', () => asked[0])
  await request.accept()
  const verifier = await until('the comparison', () => request.verifier)
  const theirs = new Promise(resolve => verifier.on('show_sas', resolve))
  void verifier.verify()
  const sas = await theirs
  await emojiOn(page)
  await sas.confirm() // first, or its last two messages can change places (verify-lost-element)
  await page.getByRole('button', {name: 'They match', exact: true}).click()
  await page.getByRole('heading', {name: 'Verified', exact: true}).waitFor()
  await page.getByRole('button', {name: 'Done'}).click()
  const banner = page.getByText('This device is verified, but not connected to the backup of your messages.')
  await banner.waitFor()
  await shot('banner')
  await openRecovery(page, SAYS)
  await page.getByText('New messages work here').waitFor()
  await shot('screen')
  await page.getByRole('link', {name: 'Back to rooms'}).click()
  step('a device that was compared, but got no key for the backup, says so')

  await page.getByRole('button', {name: 'Enter recovery key'}).click()
  await page.getByLabel('Recovery key or passphrase').waitFor()
  await shot('form')
  await page.getByRole('button', {name: 'Later'}).click()
  await banner.waitFor({state: 'detached'})
  await page.reload()
  await openRecovery(page, SAYS)
  await page.getByRole('link', {name: 'Back to rooms'}).click()
  await page.getByRole('link', {name: /Secret plans/}).click({trial: true}) // the list is back
  assert.equal(await page.getByText(/onnect\w+ to the backup/).count(), 0, 'it was put off')
  step('“Later” hides that, and Settings still says it')
}

// Comparing emoji gives a device everything but the backup: the other device has no key that opens it.
import assert from 'node:assert/strict'
import {CryptoEvent} from 'matrix-js-sdk/lib/crypto-api/index.js'
import {openSettings, post, until, untilHeard} from './fixture.mjs'
import {askOtherDevices, emojiOn} from './newcomer.mjs'

const FOREIGN = {algorithm: 'm.megolm_backup.v1.curve25519-aes-sha2', auth_data: {public_key: 'hSDwCYkwp1R0i33ctD73Wg2/Og0mOBr066SpjqqbTmo', signatures: {}}}

export const run = async world => {
  const {page, app, alice, homeserver, signIn, step, shot} = world
  const asked = []
  alice.on(CryptoEvent.VerificationRequestReceived, request => asked.push(request))
  await post(`${homeserver}/_matrix/client/v3/room_keys/version`, alice.getAccessToken(), FOREIGN)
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
  await page.getByRole('button', {name: 'They match', exact: true}).click()
  await sas.confirm()
  await page.getByRole('heading', {name: 'Verified', exact: true}).waitFor()
  await page.getByRole('button', {name: 'Done'}).click()
  const banner = page.getByText('This device is verified, but it can’t open the backup of your messages.')
  await banner.waitFor()
  await shot('banner')
  const says = async () => {
    const recovery = (await openSettings(page)).getByRole('region', {name: 'Recovery'})
    await recovery.getByText('This device can’t open the backup of your messages.').waitFor()
    return recovery
  }
  await (await says()).getByRole('link', {name: 'What to do'}).click()
  await page.getByText('This device is verified, and new messages work.').waitFor()
  await shot('screen')
  await page.getByRole('link', {name: 'Back to rooms'}).click()
  step('a device that was compared, but got no key for the backup, says so')

  await page.getByRole('button', {name: 'Later'}).click()
  await banner.waitFor({state: 'detached'})
  await page.reload()
  await says()
  await page.getByRole('link', {name: 'Back to rooms'}).click()
  assert.equal(await page.getByRole('button', {name: 'Enter recovery key'}).count(), 0, 'it was put off')
  step('“Later” hides that, and Settings still says it')
}

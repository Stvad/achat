// Cancelling a comparison of emoji on the device with the keys, after both have said that they match. Its signature is on the way by then.
import assert from 'node:assert/strict'
import {hold, openSettings, shotInBothColours, untilHeard} from './fixture.mjs'
import {askOtherDevices, emojiOn, newDevice, ownDevice, seesAsVerified} from './newcomer.mjs'

const MATCH = {name: 'They match', exact: true}

export const run = async world => {
  const {page, app, gate, alice, homeserver, me, signIn, unlock, step, shot} = world
  const id = alice.getUserId()
  await page.goto(app)
  await signIn()
  await unlock()
  const [oldToken, old] = [gate.token, await ownDevice(homeserver, me, alice, [])]
  const {page: fresh, close} = await newDevice(world, me)
  const other = await ownDevice(homeserver, me, alice, [old])
  await askOtherDevices(fresh)
  await page.getByRole('link', {name: 'Yes, show my devices'}).click()
  await page.getByRole('button', {name: 'Verify achat'}).click()
  const sheet = page.getByRole('dialog', {name: 'Verify achat'})
  await Promise.all([emojiOn(page), emojiOn(fresh)])
  const signing = Promise.withResolvers()
  const goOn = hold(gate, 'signatures')
  gate.meddle = async ({path, token}) => {
    if (token !== oldToken || !/\/keys\/signatures\/upload/.test(path)) return
    signing.resolve()
    await gate.signatures
  }
  await fresh.getByRole('button', MATCH).click()
  await sheet.getByRole('button', MATCH).click()
  await signing.promise
  await sheet.getByRole('heading', {name: 'Almost done'}).waitFor()
  await sheet.getByRole('button', {name: 'Cancel'}).click()
  await sheet.waitFor({state: 'detached'})
  const row = page.locator('.devices > li', {hasText: 'The last comparison with it didn’t finish.'})
  await row.waitFor()
  assert.equal(await row.count(), 1)
  assert.equal(await row.getByText('This device').count(), 0)
  await shotInBothColours(page, shot, 'cancelled')
  await page.getByRole('link', {name: 'Back to rooms'}).click()
  await openSettings(page)
  await row.waitFor()
  assert.ok(!(await seesAsVerified(alice, id, other)))
  goOn()
  await untilHeard(alice, 'the signature, which was on its way', () => seesAsVerified(alice, id, other))
  await row.getByText('Not verified').waitFor({state: 'detached'})
  gate.meddle = null
  await close()
  step('cancelling at the last moment says that the other device may count as verified, and it does')
}

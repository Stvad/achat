// The last messages of a comparison of emoji come late, in the wrong order or never. Both devices end up verified and with the
// keys, or say what to do. No device is left without a way to get them.
import assert from 'node:assert/strict'
import {shotInBothColours} from './fixture.mjs'
import {anotherOwnDevice, askOtherDevices, emojiOn, readsHistory, verificationStep} from './newcomer.mjs'

export const everyFewHours = 'that one can start again, and the order of the last messages, has fast tests (verification.test.ts, verificationOrder.test.ts)'

const MATCH = {name: 'They match', exact: true}
const says = (on, heading) => on.getByRole('heading', {name: heading, exact: true}).waitFor()

export const run = async world => {
  const {page, app, gate, signIn, unlock, step, shot} = world
  await page.goto(app)
  await signIn()
  await unlock()
  const isOld = token => token === oldToken
  const oldToken = gate.token

  const showDevices = async () => {
    await page.goto(`${app}/#/`)
    await page.getByRole('link', {name: 'Yes, show my devices'}).click()
  }
  /** From the list on the old device up to the emoji on both. */
  const compare = async (fresh, button) => {
    await page.getByRole('button', {name: button}).first().click()
    const [here, there] = await Promise.all([emojiOn(page), emojiOn(fresh)])
    assert.equal(here.length, 7)
    assert.deepEqual(here, there)
  }
  const pressBoth = async fresh => {
    await page.getByRole('button', MATCH).click()
    await fresh.getByRole('button', MATCH).click()
  }

  const first = await anotherOwnDevice(world)
  await askOtherDevices(first.page)
  await showDevices()
  await compare(first.page, 'Verify achat')
  gate.meddle = async ({path, token}) => (verificationStep(path) === 'done' && isOld(token) ? {status: 200, json: {}} : undefined) // it never arrives
  await pressBoth(first.page)
  await says(page, 'Verified')
  await says(first.page, 'Almost done')
  await first.page.getByText('This device counts as verified now, but your keys didn’t arrive.').waitFor()
  await first.page.getByRole('button', {name: 'Start again'}).waitFor()
  await shotInBothColours(first.page, label => shot(label, first.page), 'slow')
  await first.page.getByRole('button', {name: 'Cancel'}).click()
  gate.meddle = null
  await page.getByRole('dialog').getByRole('button', {name: 'Done'}).click()
  await first.page.getByRole('button', {name: 'Enter recovery key'}).waitFor() // it has no keys
  await askOtherDevices(first.page)
  await first.page.getByText('press “Verify again” beside this one').waitFor()
  await showDevices()
  await page.getByRole('button', {name: /^Verify achat again$/}).first().waitFor()
  await shotInBothColours(page, shot, 'again')
  await compare(first.page, /^Verify achat again$/)
  await pressBoth(first.page)
  await Promise.all([page, first.page].map(on => says(on, 'Verified')))
  await page.getByRole('dialog').getByRole('button', {name: 'Done'}).click()
  await first.page.getByRole('button', {name: 'Done'}).click()
  await readsHistory(first.page)
  await first.close()
  step('a device that was verified and never heard of it can start again, and gets the keys')

  const last = await anotherOwnDevice(world)
  await askOtherDevices(last.page)
  await showDevices()
  await compare(last.page, 'Verify achat')
  const order = []
  const confirmed = Promise.withResolvers()
  gate.meddle = async ({path, token}) => {
    const kind = verificationStep(path)
    if (!kind || !isOld(token)) {
      if (kind === 'mac') confirmed.resolve()
      return
    }
    if (kind === 'mac') {
      await confirmed.promise
      // Nothing shows when this device has heard the other's confirmation, after which it wants to send its last message.
      await new Promise(resolve => setTimeout(resolve, 2000)) // eslint-disable-line tests/no-waiting -- to see that something doesn't happen
    }
    return {before: async () => { order.push(kind) }}
  }
  await pressBoth(last.page)
  await Promise.all([page, last.page].map(on => says(on, 'Verified')))
  assert.deepEqual(order, ['mac', 'done'])
  gate.meddle = null
  await page.getByRole('dialog').getByRole('button', {name: 'Done'}).click()
  await last.page.getByRole('button', {name: 'Done'}).click()
  await readsHistory(last.page)
  await last.close()
  step('when a device’s confirmation is slow to go out, the end waits for it, and both are verified')
}

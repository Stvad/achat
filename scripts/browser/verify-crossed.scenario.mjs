// Both devices ask for a comparison at the same moment, before either has heard of the other. The engine calls off both.
import assert from 'node:assert/strict'
import {hold, openSettings, until} from './fixture.mjs'
import {anotherOwnDevice} from './newcomer.mjs'

export const everyFewHours = 'that they still get to compare has a test with the real engine (comparing-devices.test.ts)'

export const run = async world => {
  const {page, app, gate, signIn, unlock, step} = world
  await page.goto(app)
  await signIn()
  await unlock()
  const {page: other, close} = await anotherOwnDevice(world)
  await other.getByRole('link', {name: 'Use another device'}).click()
  await openSettings(page)
  const verify = page.getByRole('region', {name: 'Your devices'}).getByRole('button', {name: 'Verify achat'})
  await verify.waitFor()

  const hearAgain = hold(gate, 'syncsHeld')
  let requests = 0
  gate.meddle = ({path}) => void (/\/sendToDevice\/m\.key\.verification\.request/.test(path) && requests++)
  await Promise.all([other.getByRole('button', {name: 'Ask my other devices'}).click(), verify.click()])
  await until('both to have asked', () => requests === 2)
  hearAgain()
  const pages = [page, other]
  await Promise.all(pages.map(on => on.getByRole('heading', {name: 'Do both devices show the same?'}).waitFor()))
  assert.equal(requests, 3, 'only one of them may ask again')
  await Promise.all(pages.map(on => on.getByRole('button', {name: 'They match', exact: true}).click()))
  await Promise.all(pages.map(on => on.getByRole('heading', {name: 'Verified', exact: true}).waitFor()))
  step('when both ask at the same moment, they still get to compare')
  await close()
}

// An achat from before keys were fetched, which doesn't wait while the service worker renews the login (public/sw/login.js).
import assert from 'node:assert/strict'
import {hold, until} from './fixture.mjs'
import {readClosed, sayer, serveWorker, signInWithTokens} from './keyWorker.mjs'

export const run = async world => {
  const {page, context, app, answers, step} = world
  serveWorker(answers, {without: ['lock']})
  const auth = await signInWithTokens(world)
  const say = sayer(world)
  const beside = await context.newPage()
  await beside.goto(`${app}/icon-192.png`)
  await page.goto('about:blank')
  auth.expireAll()
  const goOn = hold(auth, 'hold')
  const reading = readClosed(beside, await say('one'))
  await until('the renewal to be asked for', () => auth.renewals === 1)
  auth.hold = null // only that one waits
  await page.goto(app)
  await page.getByRole('link', {name: /Secret plans/}).waitFor()
  assert.equal(auth.renewals, 2)
  goOn()
  const {why} = await reading
  step(`the worker said: ${why}`)
  await page.goto('about:blank')
  auth.expireAll()
  await page.goto(app)
  await say('two')
  await page.getByRole('link', {name: /Secret plans.*two/s}).waitFor()
  assert.equal(auth.refusals, 0)
  step('the worker doesn’t write its login over a newer one')

  // The other order: achat has read the old login, and the worker's renewal is the first to be done.
  await page.goto('about:blank')
  auth.expireAll()
  const [letWorkerGo, before] = [hold(auth, 'hold'), auth.renewals]
  const second = readClosed(beside, await say('three'))
  await until('the renewal to be asked for', () => auth.renewals > before)
  auth.hold = null
  const letOldGo = hold(auth, 'renewHeld')
  const opening = page.goto(app)
  await until('achat to want to renew the old login', () => auth.renewAsked > 0)
  letWorkerGo()
  step(`the worker said: ${(await second).why}`)
  letOldGo()
  await opening
  await page.getByRole('link', {name: /Secret plans.*three/s}).waitFor()
  assert.equal(auth.refusals, 0)
  step('and doesn’t use a login that achat is about to renew')

  // Both at the same moment: the server lets each have a new login, and both work.
  await page.goto('about:blank')
  auth.expireAll()
  const [letBothGo, reads] = [hold(auth, 'reading'), auth.reads]
  const third = readClosed(beside, await say('four'))
  await until('the worker’s renewal', () => auth.reads === reads + 1)
  const opens = page.goto(app)
  await until('achat’s, too', () => auth.reads === reads + 2)
  letBothGo()
  await Promise.all([third, opens])
  await page.getByRole('link', {name: /Secret plans.*four/s}).waitFor()
  await page.goto('about:blank')
  auth.expireAll()
  await page.goto(app)
  await say('five')
  await page.getByRole('link', {name: /Secret plans.*five/s}).waitFor()
  assert.equal(auth.refusals, 0)
  step('nor does it do harm when both renew at the same moment')
}

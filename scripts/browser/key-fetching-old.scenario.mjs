// achat and the service worker renew the login at the same time, and neither waits for the other. That's how it is after one has taken the lock
// from the other, which a phone had put to sleep (public/sw/login.js). What protects the login then is only how it's saved.
import {hold, until} from './fixture.mjs'
import {readClosed, sayer, serveWorker, signInWithTokens} from './keyWorker.mjs'

export const everyFewHours = 'that nobody loses the login has random tests, also without the lock (login-orders.fuzz.test.mjs)'

const PATIENT_MS = 120_000

export const run = async world => {
  const {page, context, app, answers, step} = world
  // achat opens, and closes again, while the worker waits for an answer. On a slow machine that takes longer than the worker would wait.
  serveWorker(answers, {without: ['lock'], changes: [['login', 'withinMs: 8000', `withinMs: ${PATIENT_MS}`], ['fetchKey', 'WITHIN_MS = 25_000', `WITHIN_MS = ${PATIENT_MS}`]]})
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
  await until('achat to have renewed it, too', () => auth.renewals === 2) // the list can be there before that
  goOn()
  const {why} = await reading
  step(`the worker said: ${why}`)
  await page.goto('about:blank')
  auth.expireAll()
  await page.goto(app)
  await say('two')
  await page.getByRole('link', {name: /Secret plans.*two/s}).waitFor()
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
  step('and achat goes on with the worker’s, when that was first')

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
  step('nor does it do harm when both renew at the same moment')

  // achat opens, renews it and is closed again, all while the worker's renewal is on its way.
  await page.goto('about:blank')
  auth.expireAll()
  const [letWorkerGoOn, sofar] = [hold(auth, 'hold'), auth.renewals]
  const fourth = readClosed(beside, await say('six'), PATIENT_MS)
  await until('the renewal to be asked for', () => auth.renewals === sofar + 1)
  auth.hold = null
  await page.goto(app)
  await page.getByRole('link', {name: /Secret plans.*six/s}).waitFor()
  await until('achat to have renewed it, too', () => auth.renewals === sofar + 2)
  await page.goto('about:blank')
  await until('achat to be gone', () => beside.evaluate(async () => !(await navigator.locks.query()).held.some(({name}) => name === 'achat-engine')))
  letWorkerGoOn()
  step(`the worker said: ${JSON.stringify(await fourth)}`)
  auth.expireAll()
  await page.goto(app)
  await say('seven')
  await page.getByRole('link', {name: /Secret plans.*seven/s}).waitFor()
  step('nor when achat has come and gone meanwhile')
}

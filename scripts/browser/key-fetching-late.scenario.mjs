// Renewals of the login that reach the login server late, and end a newer login (public/sw/login.js, src/engine/renewals.ts). Here the
// service worker waits only three seconds, and tries again at once.
import assert from 'node:assert/strict'
import {hold, until} from './fixture.mjs'
import {getToKnow, readClosed, sayer, serveWorker, signInWithTokens, untilKnown} from './keyWorker.mjs'

export const everyFewHours = 'that nobody loses the login has random tests of the same orders (login-orders.fuzz.test.mjs)'

export const run = async world => {
  const {page, context, browserName, app, answers, step} = world
  serveWorker(answers, {changes: [['login', 'withinMs: 8000', 'withinMs: 3000'], ['fetchKey', 'REST_MS = 10_000', 'REST_MS = 0']]})
  const auth = await signInWithTokens(world)
  const say = sayer(world)
  const beside = await context.newPage()
  await beside.goto(`${app}/icon-192.png`)
  const read = message => readClosed(beside, message)
  await getToKnow(beside, say)
  const opens = async message => {
    await page.goto(app)
    await page.getByRole('link', {name: /Secret plans/}).waitFor()
    await untilKnown(beside, 'achat to have the key, and still be signed in', message, {mayBeUnsure: true})
    await page.goto('about:blank')
  }
  await page.goto('about:blank')

  // The first renewal is given up, and gets to the server only after the second, before what that gave out was used. So it ends that.
  auth.expireAll()
  const letLateGo = hold(auth, 'renewHeld')
  const one = await say('one')
  assert.equal((await read(one)).why, 'too slow')
  assert.equal(auth.renewAsked, 1)
  auth.renewHeld = null // only that one waits
  const letAnswerGo = hold(auth, 'hold')
  const second = read(one)
  await until('the second renewal', () => auth.renewals === 1)
  letLateGo()
  await until('the late one', () => auth.renewals === 2)
  letAnswerGo()
  assert.equal((await second).text, 'one')
  assert.equal(auth.refusals, 1, 'the server says that the second is over, too')
  await opens(one)
  step('a renewal that arrives late ends the next one, and it goes on with the login from before that')

  /** The first renewal is given up, and `then` begins with the second one on its way. */
  const withALateOne = async (message, then) => {
    auth.expireAll()
    const [letLateGo, before] = [hold(auth, 'renewHeld'), auth.renewals]
    assert.equal((await read(message)).why, 'too slow')
    auth.renewHeld = null
    await then(async () => {
      letLateGo()
      await until('the late one', () => auth.renewals === before + 2)
    }, before)
  }

  const two = await say('two')
  await withALateOne(two, async (comeLate, before) => {
    const letAnswerGo = hold(auth, 'hold')
    const letFirstUseGo = hold(auth, 'askedHeld')
    const reading = read(two)
    await until('the second renewal', () => auth.renewals === before + 1)
    await comeLate()
    letAnswerGo()
    const opening = opens(two)
    letFirstUseGo()
    await Promise.all([reading, opening])
  })
  step('also when achat opens before the new login was used')

  if (browserName === 'chromium') {
    const devtools = await context.newCDPSession(beside)
    await devtools.send('ServiceWorker.enable')
    const endWorker = () => devtools.send('ServiceWorker.stopAllWorkers')
    const three = await say('three')
    await withALateOne(three, async (comeLate, before) => {
      const letFirstUseGo = hold(auth, 'anyHeld')
      void read(three).catch(() => {})
      await until('the second renewal', () => auth.renewals === before + 1)
      await until('it to be on this device', () => beside.evaluate(async () => {
        const answer = request => new Promise(resolve => { request.onsuccess = () => resolve(request.result) })
        const database = await answer(indexedDB.open('achat-session'))
        const before = await answer(database.transaction('session').objectStore('session').get('before'))
        const now = JSON.parse(new TextDecoder().decode(await answer(database.transaction('session').objectStore('session').get('current'))))
        database.close()
        return before && before.of === now.accounts[0].session.credentials.user.refresh_token
      }))
      await endWorker()
      await comeLate()
      letFirstUseGo()
      await opens(three)
    })
    step('and when the service worker was ended before it used it')

    const four = await say('four')
    auth.expireAll()
    const [letLateGo, before] = [hold(auth, 'renewHeld'), auth.renewals]
    void read(four).catch(() => {})
    await until('it to be on its way', () => auth.waitingRenewals > 0)
    auth.renewHeld = null
    await endWorker()
    const letAnswerGo = hold(auth, 'hold')
    const opening = opens(four)
    await until('achat’s renewal', () => auth.renewals === before + 1)
    letLateGo()
    await until('the late one', () => auth.renewals === before + 2)
    letAnswerGo()
    await opening
    step('and when it was ended in the middle, and its renewal ends achat’s own')

    // The same, and the server is busy just when achat tries the login from before.
    const five = await say('five')
    auth.expireAll()
    const letLateOneGo = hold(auth, 'renewHeld')
    void read(five).catch(() => {})
    await until('it to be on its way', () => auth.waitingRenewals > 0)
    auth.renewHeld = null
    await endWorker()
    const [letAnswerCome, sofar] = [hold(auth, 'hold'), auth.renewals]
    const again = opens(five)
    await until('achat’s renewal', () => auth.renewals === sofar + 1)
    const newest = auth.newest
    letLateOneGo()
    await until('the late one', () => auth.renewals === sofar + 2)
    auth.busyFor = token => token !== newest && !auth.busy
    letAnswerCome()
    await again
    assert.equal(auth.busy, 1)
    auth.busyFor = null
    step('and when the server is busy just then')

    // achat renews the login itself, saves it, and is closed before it uses it.
    const six = await say('six')
    auth.expireAll()
    const letSixGo = hold(auth, 'renewHeld')
    void read(six).catch(() => {})
    await until('it to be on its way', () => auth.waitingRenewals > 0)
    auth.renewHeld = null
    await endWorker()
    const [letUseGo, until6] = [hold(auth, 'anyHeld'), auth.renewals]
    await page.goto(app)
    await until('achat’s renewal', () => auth.renewals === until6 + 1)
    await until('it to be on this device', () => beside.evaluate(async newest => {
      const answer = request => new Promise(resolve => { request.onsuccess = () => resolve(request.result) })
      const database = await answer(indexedDB.open('achat-session'))
      const now = new TextDecoder().decode(await answer(database.transaction('session').objectStore('session').get('current')))
      database.close()
      return now.includes(newest)
    }, auth.newest))
    await page.goto('about:blank')
    letSixGo()
    await until('the late one', () => auth.renewals === until6 + 2)
    letUseGo()
    await opens(six)
    step('and when achat was closed before it used its own')
  }
}

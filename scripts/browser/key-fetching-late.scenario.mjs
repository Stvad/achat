// Renewals of the login that reach the login server late (public/sw/login.js). Here the service worker waits only a second, and tries again at once.
import assert from 'node:assert/strict'
import {hold, until} from './fixture.mjs'
import {isKnown, readClosed, sayer, serveWorker, signInWithTokens} from './keyWorker.mjs'

export const run = async world => {
  const {page, context, app, answers, step} = world
  serveWorker(answers, {changes: [['login', 'WITHIN_MS = 8000', 'WITHIN_MS = 1000'], ['fetchKey', 'REST_MS = 10_000', 'REST_MS = 0']]})
  const auth = await signInWithTokens(world)
  const say = sayer(world)
  const beside = await context.newPage()
  await beside.goto(`${app}/icon-192.png`)
  const read = message => readClosed(beside, message)
  const first = await say('first')
  await until('the engine to know whose device it is', () => beside.evaluate(isKnown, first))
  const opens = async message => {
    await page.goto(app)
    await page.getByRole('link', {name: /Secret plans/}).waitFor()
    await until('achat to have the key', () => beside.evaluate(isKnown, message))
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
  assert.equal((await second).why, 'not renewed')
  assert.equal(auth.refusals, 1, 'the server says that the second is over, too')
  await opens(one)
  assert.equal(auth.refusals, 1, 'achat isn’t signed out')
  step('a renewal that arrives late ends the next one, and the login from before that is put back')
}

// The trial of issue #24: an achat from before, which doesn't wait for the service worker's renewal of the login.
import assert from 'node:assert/strict'
import {hold, until} from './fixture.mjs'
import {addTrial, askWorker, signInWithTokens} from './trialWorker.mjs'

export const run = async world => {
  const {page, context, app, homeserver, alice, bob, roomId, answers, step} = world
  addTrial(answers, {without: ['lock']})
  const auth = await signInWithTokens(world)
  const say = async body => {
    await bob.getCrypto().forceDiscardSession(roomId)
    const {event_id: eventId} = await bob.sendTextMessage(roomId, body)
    const {sender, content} = await (await fetch(`${homeserver}/_matrix/client/v3/rooms/${encodeURIComponent(roomId)}/event/${encodeURIComponent(eventId)}`, {headers: {Authorization: `Bearer ${alice.getAccessToken()}`}})).json()
    return {roomId, sender, content}
  }
  const beside = await context.newPage()
  await beside.goto(`${app}/icon-192.png`)
  await page.goto('about:blank')
  auth.expireAll()
  const goOn = hold(auth, 'hold')
  const reading = askWorker(beside, await say('one'))
  await until('the renewal to be asked for', () => auth.renewals === 1)
  auth.hold = null // only that one waits
  await page.goto(app)
  await page.getByRole('link', {name: /Secret plans.*one/s}).waitFor()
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
  const second = askWorker(beside, await say('three'))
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
}

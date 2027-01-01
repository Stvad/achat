// Comparing emoji with another person, who uses Element's library, and what achat says when their identity changes.
import assert from 'node:assert/strict'
import {CryptoEvent} from 'matrix-js-sdk/lib/crypto-api/index.js'
import {device, eventsIn, openRoom, PASSWORD, until, untilHeard} from './fixture.mjs'
import {emojiOn} from './newcomer.mjs'

export const everyFewHours = 'that nothing goes to a changed identity (comparing-people.test.ts), and the warnings (Conversation.test.tsx, VerifyPerson.test.tsx), have fast tests'

/** Keeps the engine at hand, to ask it what achat asks it. */
export const prepare = context => context.addInitScript(() => {
  const {postMessage} = Worker.prototype
  Worker.prototype.postMessage = function (...sent) {
    if (sent[0]?.request?.kind === 'call') window.testEngine = this
    return postMessage.apply(this, sent)
  }
})
const hasHeardOfChange = (page, personId) => page.evaluate(user_id => new Promise(resolve => {
  const hear = ({data}) => {
    if (data.id !== -1) return // achat counts up from 1
    window.testEngine.removeEventListener('message', hear)
    resolve(data.value?.verification_violation === true)
  }
  window.testEngine.addEventListener('message', hear)
  window.testEngine.postMessage({id: -1, request: {kind: 'call', method: 'encryption.user_security', params: {user_id}}})
}), personId)

/** Bob's half, up to where he has to say whether the emoji are the same. */
const emojiFor = async request => {
  const verifier = await until('the comparison', () => request.verifier)
  const shown = new Promise(resolve => verifier.on('show_sas', resolve))
  void verifier.verify().catch(() => {})
  return verifier.getShowSasCallbacks() ?? shown
}

export const run = async ({page, app, homeserver, alice, bob, friend, roomId, signIn, unlock, step, shot}) => {
  const [aliceId, bobId] = [alice.getUserId(), bob.getUserId()]
  const asked = []
  bob.on(CryptoEvent.VerificationRequestReceived, request => asked.push(request))
  const trusts = async () => (await bob.getCrypto().getUserVerificationStatus(aliceId)).isCrossSigningVerified()
  const screen = page.getByRole('region', {name: 'Who is this?'})
  const about = page.getByRole('region', {name: 'About'})
  const box = page.getByLabel('Message', {exact: true})
  const chooseBob = async () => {
    await page.goto(`${app}/#/room/${encodeURIComponent(roomId)}/about`)
    await about.getByRole('button', {name: new RegExp(bobId)}).click()
  }

  await page.goto(app)
  await signIn()
  await page.goto(`${app}/#/screen/verify/${encodeURIComponent(bobId)}`)
  await screen.getByRole('link', {name: 'get your keys onto this device'}).waitFor()
  assert.equal(await screen.getByRole('button', {name: /^Ask/}).count(), 0)
  await screen.getByRole('link', {name: 'Back to rooms'}).click()
  await unlock()
  step('a device without the account’s keys verifies nobody')

  await chooseBob()
  await shot('menu')
  await page.getByRole('button', {name: 'Verify', exact: true}).click()
  await screen.getByText('You both see a few emoji').waitFor()
  await shot('before')
  await screen.getByRole('button', {name: /^Ask/}).click()
  await screen.getByText(/^Waiting for/).waitFor()
  await shot('waiting')
  const invited = await until('Bob to be invited to a chat of two', () => bob.getRooms().find(room => room.getMyMembership() === 'invite'))
  await bob.joinRoom(invited.roomId)
  const request = await until('Bob to be asked', () => asked[0])
  await request.accept()
  let theirs = await emojiFor(request)
  assert.deepEqual(await emojiOn(page), theirs.sas.emoji.map(([symbol]) => symbol))
  await shot('emoji')
  await page.getByRole('button', {name: 'They match', exact: true}).click()
  await screen.getByText(/has to say so too/).waitFor()
  assert.ok(!(await alice.getCrypto().getUserVerificationStatus(bobId)).isCrossSigningVerified(), 'one side alone verifies nobody')
  const hasHers = () => eventsIn(bob, invited.roomId).some(event => event.getType() === 'm.key.verification.mac' && event.getSender() === alice.getUserId())
  await untilHeard(bob, 'Bob’s app to have that', hasHers) // or its last two messages can change places (verify-lost-element)
  await theirs.confirm()
  await screen.getByRole('heading', {name: 'Verified', exact: true}).waitFor()
  await until('Bob to see it too', trusts)
  await until('Alice’s other device to see it', async () => (await alice.getCrypto().getUserVerificationStatus(bobId)).isCrossSigningVerified())
  await shot('done')
  await screen.getByRole('button', {name: 'Done'}).click()
  await about.getByRole('button', {name: new RegExp(bobId)}).getByRole('img', {name: 'Verified', exact: true}).waitFor()
  await shot('people')
  step('two people verify each other, once both say that the emoji match')

  const chat = `${app}/#/room/${encodeURIComponent(invited.roomId)}`
  await page.goto(chat)
  await page.getByRole('link', {name: 'Verified', exact: true}).waitFor()
  await box.fill('still here')
  await shot('chat')
  await bob.setDisplayName('Bob ✅ 🛡️')
  await page.getByRole('heading', {name: 'Bob', exact: true}).waitFor()
  await page.reload()
  await page.getByRole('link', {name: 'Verified', exact: true}).waitFor()
  assert.equal(await page.getByText('Verified', {exact: true}).count(), 0)
  step('the shield stays after starting again, and a name can’t have one of its own')

  await alice.invite(invited.roomId, '@somebody:localhost')
  await page.getByRole('link', {name: 'Verified', exact: true}).waitFor({state: 'detached'})
  await alice.kick(invited.roomId, '@somebody:localhost')
  await page.getByRole('link', {name: 'Verified', exact: true}).waitFor()
  step('a chat with a third person in it has no shield')

  const other = await device(homeserver, friend)
  await page.getByText(/is signed in on a device they haven’t confirmed/).waitFor({timeout: 40_000})
  await page.getByRole('link', {name: 'Verified, but signed in on an unconfirmed device'}).waitFor()
  await box.waitFor()
  await shot('unconfirmed')
  await other.logout(true)
  await page.getByText(/is signed in on a device they haven’t confirmed/).waitFor({state: 'detached', timeout: 40_000})
  step('a device that a verified person hasn’t confirmed is pointed out')

  const inChat = body => bob.getRoom(invited.roomId).getLiveTimeline().getEvents().some(event => event.getContent().body === body)
  await bob.getCrypto().bootstrapCrossSigning({
    setupNewCrossSigning: true,
    authUploadDeviceSigningKeys: send => send({type: 'm.login.password', identifier: {type: 'm.id.user', user: friend}, password: PASSWORD}),
  })
  // Before that a message can still go out (docs/decisions/0021-verifying-people.md).
  await until('the engine to hear of it', () => hasHeardOfChange(page, bobId))
  // At once, which can be before achat has looked again.
  if (await box.isVisible()) await page.getByRole('button', {name: 'Send'}).click({timeout: 2000}).catch(() => {})
  await page.getByText('Is this still Bob?').waitFor({timeout: 40_000})
  await box.waitFor({state: 'detached'})
  await page.getByRole('link', {name: 'No longer verified'}).waitFor()
  await shot('changed')
  await page.getByRole('link', {name: 'Back to rooms'}).click()
  await openRoom(page, /Secret plans/)
  await page.getByText('Is this still Bob?').waitFor()
  assert.equal(await box.count(), 0)
  await page.reload()
  await page.getByText('Is this still Bob?').waitFor()
  assert.equal(await box.count(), 0)
  assert.ok(!inChat('still here'), 'it didn’t go to the new identity')
  step('when a verified person’s identity changes, nothing can be sent until someone decides, also after starting again')

  await page.goto(`${app}/#/`)
  const second = await bob.getCrypto().requestVerificationDM(aliceId, invited.roomId)
  await page.getByText(/wants to compare emoji with you/).waitFor()
  await shot('asked')
  await page.getByRole('link', {name: 'Go on'}).click()
  await screen.getByText(/isn’t verified any more/).waitFor()
  await shot('changed-page')
  await screen.getByRole('button', {name: 'Compare emoji now'}).click()
  await until('Alice to accept', () => second.phase === 3)
  void second.startVerification('m.sas.v1')
  theirs = await emojiFor(second)
  assert.deepEqual(await emojiOn(page), theirs.sas.emoji.map(([symbol]) => symbol))
  await theirs.mismatch()
  await screen.getByText(/You didn’t see the same/).waitFor()
  await shot('different')
  await screen.getByRole('button', {name: 'Close'}).click()
  await page.goto(chat)
  await page.getByText('Is this still Bob?').waitFor()
  step('different emoji verify nobody, and the warning stays')

  page.once('dialog', dialog => dialog.accept())
  await page.getByRole('button', {name: 'Write anyway'}).click()
  await box.waitFor()
  assert.equal(await box.inputValue(), 'still here')
  assert.equal(await page.getByRole('link', {name: /erified/}).count(), 0)
  await page.getByRole('button', {name: 'Send'}).click()
  await until('Bob to read it', () => inChat('still here'))
  step('someone can go on without verifying, and then nothing says verified')
}

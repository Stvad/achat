// The identity of somebody verified changes at the very moment that something is sent. achat can't know yet, so only the engine can stop it.
import assert from 'node:assert/strict'
import {CryptoEvent} from 'matrix-js-sdk/lib/crypto-api/index.js'
import {openRoom, PASSWORD, until} from './fixture.mjs'

/** On Alice's other device. The browser hears of it from the server. */
const verify = async (alice, bob, roomId) => {
  const asked = new Promise(resolve => bob.on(CryptoEvent.VerificationRequestReceived, resolve))
  const mine = await alice.getCrypto().requestVerificationDM(bob.getUserId(), roomId)
  const theirs = await asked
  await theirs.accept()
  await until('both to be ready', () => mine.phase === 3 && theirs.phase === 3)
  await mine.startVerification('m.sas.v1')
  await Promise.all([[mine, alice, bob], [theirs, bob, alice]].map(async ([request, me, other]) => {
    const verifier = await until('the comparison', () => request.verifier)
    const shown = new Promise(resolve => verifier.on('show_sas', resolve))
    void verifier.verify().catch(() => {}) // now and then it never says that it's over
    await (verifier.getShowSasCallbacks() ?? await shown).confirm() // they can have been there first
    await until('the other to count as verified', async () => (await me.getCrypto().getUserVerificationStatus(other.getUserId())).isCrossSigningVerified())
  }))
}

export const run = async ({page, app, gate, alice, bob, friend, roomId, signIn, unlock, step, shot}) => {
  await page.goto(app)
  await signIn()
  await unlock()
  await verify(alice, bob, roomId)
  await page.goto(`${app}/#/room/${encodeURIComponent(roomId)}/about`)
  await page.getByRole('region', {name: 'About'}).getByRole('button', {name: new RegExp(bob.getUserId())}).getByRole('img', {name: 'Verified', exact: true}).waitFor({timeout: 40_000})
  await page.goto(`${app}/#/`)
  await openRoom(page, /Secret plans/)
  const box = page.getByLabel('Message', {exact: true})
  const got = body => bob.getRoom(roomId).getLiveTimeline().getEvents().filter(event => event.getContent().body === body).length
  const send = async text => {
    await box.fill(text)
    await page.getByRole('button', {name: 'Send', exact: true}).click()
  }
  await send('to the Bob I know')
  await until('Bob to read it', () => got('to the Bob I know') === 1)

  const answer = Promise.withResolvers()
  const [asked, sent] = [[], []]
  gate.meddle = ({method, path}) => {
    if (method === 'PUT' && /\/send\/m\.room\.encrypted\//.test(path)) sent.push(path)
    if (!/\/keys\/query/.test(path)) return
    asked.push(path)
    return {before: () => answer.promise}
  }
  await bob.getCrypto().bootstrapCrossSigning({
    setupNewCrossSigning: true,
    authUploadDeviceSigningKeys: send => send({type: 'm.login.password', identifier: {type: 'm.id.user', user: friend}, password: PASSWORD}),
  })
  await until('the engine to ask what changed', () => asked.length)
  await send('to whom?')
  const mine = page.locator('.message', {hasText: 'to whom?'})
  await mine.waitFor()
  assert.equal(await page.getByText('Is this still').count(), 0, 'achat can’t know it yet')
  answer.resolve()
  await page.getByText(/^Is this still/).waitFor()
  await mine.getByText('Not sent yet. Trying again…').waitFor()
  await shot('held-back')
  assert.deepEqual([sent, got('to whom?')], [[], 0])
  await page.reload()
  await page.getByText(/^Is this still/).waitFor()
  await mine.getByText('Not sent yet. Trying again…').waitFor()
  assert.deepEqual([sent, got('to whom?')], [[], 0])
  step('nothing goes out to an identity that changed while it was being sent, also after starting again')

  page.once('dialog', dialog => dialog.accept())
  await page.getByRole('button', {name: 'Write anyway'}).click()
  await box.waitFor()
  await until('Bob to read it', () => got('to whom?') === 1, 60_000)
  await until('it to be sent', () => page.locator('.message[data-status=sent]', {hasText: 'to whom?'}).count())
  await send('good')
  await until('the next one', () => got('good') === 1)
  assert.equal(got('to whom?'), 1)
  step('once somebody decides to write anyway, it goes out by itself')
}

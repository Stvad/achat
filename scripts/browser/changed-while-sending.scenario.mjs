// The identity of somebody verified changes at the very moment that something is sent. achat can't know yet, so only the engine can stop it.
import assert from 'node:assert/strict'
import {openRoom, PASSWORD, post, until} from './fixture.mjs'

/** On Alice's other device. The browser hears of it from the server. Comparing emojis isn't what this is about, and two clients that
 *  do it now and then wait for each other for ever. So it signs Bob's identity, as it does at the end of that. */
const verify = async (alice, bob) => {
  const [mine, his] = [alice.getCrypto(), bob.getCrypto()]
  await until('Alice’s other device to know him', () => mine.userHasCrossSigningKeys(bob.getUserId(), true))
  const identity = await mine.olmMachine.getIdentity(his.olmMachine.userId)
  await mine.outgoingRequestProcessor.makeOutgoingRequest(await identity.verify())
  await until('him to count as verified there', async () => (await mine.getUserVerificationStatus(bob.getUserId())).isCrossSigningVerified())
}

export const run = async ({page, app, gate, alice, bob, friend, roomId, signIn, unlock, step, shot}) => {
  await page.goto(app)
  await signIn()
  await unlock()
  await verify(alice, bob)
  await page.goto(`${app}/#/room/${encodeURIComponent(roomId)}/about`)
  await page.getByRole('region', {name: 'About'}).getByRole('button', {name: new RegExp(bob.getUserId())}).getByRole('img', {name: 'Verified', exact: true}).waitFor({timeout: 40_000}).catch(async error => {
    // Once, achat took his device for one that he hasn't confirmed, and it isn't known who was wrong (#201).
    const {device_keys: {[bob.getUserId()]: devices}} = await (await post(`${bob.baseUrl}/_matrix/client/v3/keys/query`, bob.getAccessToken(), {device_keys: {[bob.getUserId()]: []}})).json()
    throw new Error(`${error.message}\nOn the server, his devices are signed by ${JSON.stringify(Object.values(devices).map(({signatures}) => Object.keys(signatures[bob.getUserId()])))}`)
  })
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

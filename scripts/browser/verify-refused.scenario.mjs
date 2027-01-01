// Comparing emoji that doesn't end well: whoever asked gets no key and no signature.
import assert from 'node:assert/strict'
import {CryptoEvent, VerificationPhase} from 'matrix-js-sdk/lib/crypto-api/index.js'
import {openSettings, until, untilHeard} from './fixture.mjs'
import {anotherOwnDevice, ownDevice, seesAsVerified} from './newcomer.mjs'

export const everyFewHours = 'that nobody gets a key or a signature who was refused has a test with the real engine (refusedComparison.test.ts)'

export const run = async world => {
  const {page, app, gate, alice, bob, homeserver, me, signIn, unlock, step, shot} = world
  const id = alice.getUserId()
  const atElement = []
  alice.on(CryptoEvent.VerificationRequestReceived, request => atElement.push(request))
  await page.goto(app)
  await signIn()
  await unlock()
  const holder = await ownDevice(homeserver, me, alice, [])
  const {page: other, close, kept, id: newcomer} = await anotherOwnDevice(world)
  /** Secrets travel encrypted from device to device, and nobody writes a message meanwhile. */
  const encrypted = []
  gate.meddle = ({path, body}) => void (/\/sendToDevice\/m\.room\.encrypted/.test(path) && body.includes(newcomer) && encrypted.push(path))
  const gotNothing = async how => {
    await other.getByRole('link', {name: 'Back to rooms'}).click()
    await other.getByRole('button', {name: 'Enter recovery key'}).waitFor()
    await alice.getCrypto().getUserDeviceInfo([id], true)
    assert.ok(!(await seesAsVerified(alice, id, newcomer)), `${how}: nothing may be signed`)
    assert.deepEqual(encrypted, [], `${how}: no key may be sent`)
  }
  const line = page.getByText('Did you just sign in somewhere?')
  /** Gives the request as the other app gets it. Only once the earlier ones are over there: it calls off two that are open at once. */
  const ask = async () => {
    await until('the last request to be over', () => atElement.every(({phase}) => phase === VerificationPhase.Cancelled))
    const before = atElement.length
    await other.getByRole('link', {name: 'Use another device'}).click()
    await other.getByRole('button', {name: 'Ask my other devices'}).click()
    await other.getByText('Waiting for your other device').waitFor()
    return untilHeard(alice, 'the request', () => atElement[before])
  }

  const heard = []
  page.on('console', message => /received to-device verification request/.test(message.text()) && heard.push('page'))
  await bob.getCrypto().getUserDeviceInfo([id], true)
  const stranger = await bob.getCrypto().requestDeviceVerification(id, holder)
  await until('achat to get the stranger’s request', () => heard.length)
  assert.equal(await line.count(), 0)
  assert.equal(stranger.phase, VerificationPhase.Requested, 'nobody may have answered')
  await stranger.cancel()
  const n = kept.logged.length
  await other.getByRole('link', {name: 'Use another device'}).click()
  await other.getByRole('button', {name: 'Ask my other devices'}).click()
  await line.waitFor()
  const another = await bob.getCrypto().requestDeviceVerification(id, newcomer)
  await until('the new device to get the stranger’s request', () => kept.logged.slice(n).some(text => /received to-device verification request/.test(text)))
  await other.getByText('Waiting for your other device').waitFor()
  assert.equal(another.phase, VerificationPhase.Requested, 'nobody may have answered')
  step('a request from another account does nothing, even while one is expected')

  await page.getByRole('button', {name: 'No', exact: true}).click()
  await page.getByText('someone else may know your password').waitFor()
  await shot('no')
  await other.getByRole('button', {name: 'Ask again'}).waitFor()
  await gotNothing('declined')
  await page.getByRole('link', {name: 'Show my devices'}).click()
  await page.getByRole('region', {name: 'Your devices'}).getByRole('button', {name: 'Verify achat'}).waitFor()
  await page.getByRole('link', {name: 'Back to rooms'}).click()
  const before = heard.length
  await ask()
  await until('achat to hear it', () => heard.length > before)
  assert.equal(await line.count(), 0, 'not again after a No')
  step('“No” says what to do, and then there’s no more asking for a while')

  const sheet = page.getByRole('dialog', {name: 'Verify achat'})
  const compare = async () => {
    await page.getByRole('region', {name: 'Your devices'}).getByRole('button', {name: 'Verify achat'}).click()
    await Promise.all([page, other].map(on => on.getByRole('heading', {name: 'Do both devices show the same?'}).waitFor()))
  }
  await openSettings(page)
  await compare()
  await sheet.getByRole('button', {name: 'They don’t match'}).click()
  await sheet.getByText('Someone may be in between').waitFor()
  await other.getByText('The emoji weren’t the same').waitFor()
  await shot('different')
  await sheet.getByRole('button', {name: 'Close'}).click()
  await gotNothing('mismatched')
  step('emoji that differ verify nothing')

  await ask()
  await compare()
  await other.getByRole('button', {name: 'They match', exact: true}).click()
  await page.keyboard.press('Escape')
  await sheet.waitFor({state: 'detached'})
  await other.getByRole('heading', {name: 'Not verified'}).waitFor()
  await gotNothing('cancelled')
  step('nor does calling it off after the other side said that they match')

  const request = await ask()
  await request.accept()
  const verifier = await until('the comparison', () => request.verifier)
  verifier.verify().catch(() => {})
  await other.getByRole('heading', {name: 'Do both devices show the same?'}).waitFor()
  await other.getByRole('button', {name: 'They match', exact: true}).click()
  await request.cancel({code: 'm.timeout', reason: 'The verification process timed out.'})
  await other.getByRole('heading', {name: 'Not verified'}).waitFor()
  await gotNothing('timed out')
  step('nor one that times out')
  await close()
}

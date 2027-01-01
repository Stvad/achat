// Comparing emoji on two of Alice's own devices, which hands her keys to the new one: that whoever shouldn't gets nothing. That nobody is left without a way
// to get them is in comparing-again.test.ts, and what it says meanwhile in src/features/devices.
import {VerificationPhase} from 'matrix-js-sdk/lib/crypto-api/index.js'
import {expect, it} from 'vitest'
import {type Achat, pause, soon} from './achat.ts'
import {nowOf, requestsTo, takeUp, untilIt} from './comparing.ts'
import {knows, phoneAndNewDevice} from './twoDevices.ts'

/** Until it hears a request of somebody's. Begin it before that. */
const hears = ({engine}: Achat, from: string) => {
  let isHeard = false
  engine.onEvent(event => { if (event.type === 'verification' && event.user_id === from) isHeard = true })
  return () => soon(() => expect(isHeard, 'a request of theirs').toBe(true))
}

it('doesn’t answer another account, also not while a request is expected', async () => {
  const {bob, alice, old, fresh} = await phoneAndNewDevice()
  const [id, crypto] = [alice.getUserId()!, bob.getCrypto()!]
  await crypto.getUserDeviceInfo([id], true)
  const ask = async ({achat, id: device}: typeof old) => {
    await knows(achat, bob.getUserId()!, bob.getDeviceId()!)
    const heard = hears(achat, bob.getUserId()!)
    const request = await crypto.requestDeviceVerification(id, device)
    await heard()
    await pause(300)
    return request
  }
  const first = await ask(old)
  expect([old.verification.asked(), old.achat.chat.verifyPerson.asked(), first.phase]).toEqual([null, null, VerificationPhase.Requested])
  await first.cancel() // his own app calls off two that are open at once
  await fresh.verification.join()
  const second = await ask(fresh)
  expect([nowOf(fresh.verification), second.phase]).toEqual([{step: 'waiting', asked: true}, VerificationPhase.Requested])
})

it('gives nothing to a device that was declined', async () => {
  const {old, fresh, ask, expectNothingGiven} = await phoneAndNewDevice()
  await ask()
  old.verification.decline()
  await untilIt(fresh.verification, {step: 'waiting', asked: false})
  await expectNothingGiven()
  expect(old.verification.asked()).toBeNull()
})

it('gives nothing when the emoji differ, whatever the other side says, and warns on both', async () => {
  const {old, fresh, ask, compare, newOneSaysTheyMatch, expectNothingGiven} = await phoneAndNewDevice()
  await ask()
  await compare()
  await newOneSaysTheyMatch()
  await old.verification.differ()
  await Promise.all([old, fresh].map(({verification}) => untilIt(verification, {step: 'ended', why: 'different'})))
  await expectNothingGiven()
})

it('gives nothing when it’s called off after the other side said that they match', async () => {
  const {old, fresh, ask, compare, newOneSaysTheyMatch, expectNothingGiven} = await phoneAndNewDevice()
  await ask()
  await compare()
  await newOneSaysTheyMatch()
  old.verification.stop()
  await untilIt(fresh.verification, {step: 'ended', why: 'failed'})
  await expectNothingGiven()
})

it('gives nothing when it takes too long after this side said that they match', async () => {
  const {alice, fresh, expectNothingGiven} = await phoneAndNewDevice()
  const asked = requestsTo(alice)
  await fresh.verification.join()
  const request = await asked.nth(0)
  await takeUp(request, fresh.verification)
  await fresh.verification.match()
  await request.cancel({code: 'm.timeout', reason: 'The verification process timed out.'})
  await untilIt(fresh.verification, {step: 'ended', why: 'failed'})
  await expectNothingGiven()
})

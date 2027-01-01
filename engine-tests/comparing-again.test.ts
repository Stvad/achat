// Comparing emoji on two of Alice's own devices when something goes wrong on the way: nobody is left without a way to get the keys.
import {expect, it, onTestFinished} from 'vitest'
import {type Achat, pause, reads, soon} from './achat.ts'
import {bothSayTheyMatch, DONE, isSigned, nowOf, requestsTo, takeUp, untilIt, untilTheySeeTheSame} from './comparing.ts'
import {deafen, hold} from './network.ts'
import {FOREIGN_BACKUP, post, untilHeard, verificationStep} from './shared.ts'
import {phoneAndNewDevice, withNewDevice} from './twoDevices.ts'

const status = async ({engine, recovery}: Achat) => recovery.toEncryptionStatus(await engine.rpc.encryption.status())
/** Whether it has the key for reminders and the like, which other apps know nothing of. */
const opensAccountData = async ({engine}: Achat) => (await engine.rpc.encryption.status()).account_data_key
const readsHistory = (achat: Achat, roomId: string) => reads(achat, roomId, 'written before achat existed')

it('gets the keys from its second comparison if the end of the first one never came', async () => {
  const {roomId, phone, old, fresh, rowOf, keysSent, ask, compare} = await phoneAndNewDevice()
  const {between} = phone.network
  await ask()
  await compare()
  phone.network.between = async (request, send) => (verificationStep(request.url) === 'done' ? Response.json({}) : between!(request, send))
  await Promise.all([old, fresh].map(({verification}) => verification.match()))
  await untilIt(old.verification, DONE)
  await untilIt(fresh.verification, {step: 'matched', isSlow: true, isKeyless: true})
  phone.network.between = between
  for (const {verification} of [old, fresh]) verification.stop()
  expect([fresh.verification.canJoin(), await status(fresh.achat), keysSent()]).toEqual([true, 'locked', 0])
  await ask()
  expect(await rowOf()).toMatchObject({verified: true, canVerify: true})
  await compare()
  await bothSayTheyMatch(old.verification, fresh.verification)
  await readsHistory(fresh.achat, roomId)
  expect(keysSent()).toBeGreaterThan(0)
})

it('sends its confirmation before the end, however slow that is to go out', async () => {
  const {roomId, phone, old, fresh, ask, compare} = await phoneAndNewDevice()
  await ask()
  await compare()
  const sent: string[] = []
  phone.network.between = async (request, send) => {
    const step = verificationStep(request.url)
    if (step === 'mac') await pause(1000) // the other's is here long before that, and then this one wants to send the end
    if (step) sent.push(step)
    return send(request)
  }
  await bothSayTheyMatch(old.verification, fresh.verification)
  expect(sent).toEqual(['mac', 'done'])
  await readsHistory(fresh.achat, roomId)
  await soon(async () => expect(await opensAccountData(fresh.achat)).toBe(true))
})

// The other device gives none to one that it hasn't verified yet.
it.each(['the end of the comparison is to go out', 'the answer to its own confirmation is'])('gets all keys, however slow %s', async what => {
  const {roomId, device, old, fresh, ask, compare} = await phoneAndNewDevice()
  const sent: string[] = []
  const heard = Promise.withResolvers<void>()
  device.network.between = async (request, send) => {
    const step = verificationStep(request.url) ?? /\/sendToDevice\/(m\.secret\.request)\//.exec(request.url)?.[1]
    if (step === 'done' && what.startsWith('the end')) await pause(1000) // the engine asks for the keys meanwhile, and only once
    if (step) sent.push(step)
    const answer = await send(request)
    if (step === 'mac' && what.startsWith('the answer')) await pause(1500)
    if (/\/sync\b/.test(request.url) && (await answer.clone().text()).includes('m.key.verification.mac')) heard.resolve()
    return answer
  }
  await ask()
  await compare()
  // The other one first. Then the engine sends its end by another way than the requests.
  await old.verification.match()
  await heard.promise
  await pause(200)
  await fresh.verification.match()
  await soon(async () => expect(await status(fresh.achat)).toBe('ready'))
  expect(sent.slice(sent.indexOf('mac'), sent.indexOf('mac') + 3)).toEqual(['mac', 'done', 'm.secret.request'])
  await soon(async () => expect(await opensAccountData(fresh.achat)).toBe(true))
  await readsHistory(fresh.achat, roomId)
})

it('can start again after another app sent its last two messages in the wrong order, and gets the keys that such an app has', async () => {
  const {alice, roomId, fresh} = await withNewDevice()
  const asked = requestsTo(alice)
  const {http} = alice
  const compare = async (nth: number) => {
    await fresh.verification.join()
    return takeUp(await asked.nth(nth), fresh.verification)
  }
  const first = await compare(0)
  const [send, confirmed, ended] = [http.authedRequest, Promise.withResolvers<void>(), Promise.withResolvers<void>()]
  http.authedRequest = (async (...sent: Parameters<typeof send>) => {
    const step = verificationStep(sent[1])
    if (step === 'mac') {
      confirmed.resolve()
      await ended.promise
    }
    const answer = await send.apply(http, sent)
    if (step === 'done') ended.resolve()
    return answer
  }) as typeof send
  void first.confirm()
  await confirmed.promise
  await fresh.verification.match()
  await untilIt(fresh.verification, {step: 'matched', isSlow: true, isKeyless: true})
  http.authedRequest = send
  const second = await compare(1)
  await Promise.all([fresh.verification.match(), second.confirm()])
  await untilIt(fresh.verification, DONE)
  await readsHistory(fresh.achat, roomId)
  expect(await opensAccountData(fresh.achat), 'the other app has no key for reminders').toBe(false)
  await fresh.achat.unlock()
  await soon(async () => expect(await opensAccountData(fresh.achat)).toBe(true))
})

it('verifies the other device all the same if it’s called off once both said that they match, which gives it the keys', async () => {
  const {alice, roomId, phone, old, fresh, rowOf, ask, compare} = await phoneAndNewDevice()
  await ask()
  await compare()
  /** As an open list of devices does: it looks again only when it's told to. */
  let listed = (await rowOf())?.verified
  onTestFinished(old.achat.chat.devices.watch(() => void rowOf().then(row => { listed = row?.verified })))
  expect(listed).toBe(false)
  const signing = hold(phone, ({url}) => url.includes('/keys/signatures/upload'))
  await Promise.all([old, fresh].map(({verification}) => verification.match()))
  await signing.asked
  expect(nowOf(old.verification)).toEqual({step: 'matched', isSlow: false})
  old.verification.stop()
  expect(await isSigned(alice, alice.getUserId()!, fresh.id)).toBe(false)
  signing()
  await untilHeard(alice, 'the signature', () => isSigned(alice, alice.getUserId()!, fresh.id))
  await soon(() => expect(listed).toBe(true))
  await untilIt(fresh.verification, DONE)
  await readsHistory(fresh.achat, roomId)
})

it('still gets to compare when both ask at the same moment', async () => {
  const {phone, device, old, fresh} = await phoneAndNewDevice()
  let asked = 0
  const both = [phone, device].map(one => deafen(one, async (request, send) => {
    if (verificationStep(request.url) === 'request') asked++
    return send(request)
  }))
  await Promise.all([fresh.verification.join(), old.verification.start(fresh.id)])
  expect(asked).toBe(2)
  both.forEach(hearAgain => hearAgain())
  await untilTheySeeTheSame(old.verification, fresh.verification)
  expect(asked, 'only one of them asks again').toBe(3)
  await bothSayTheyMatch(old.verification, fresh.verification)
})

it('knows that it isn’t connected to the backup if the other device had no key for that', async () => {
  const {alice, bob, homeserver, roomId, fresh} = await withNewDevice()
  await post(`${homeserver}/_matrix/client/v3/room_keys/version`, alice.getAccessToken(), FOREIGN_BACKUP)
  const asked = requestsTo(alice)
  await fresh.verification.join()
  const sas = await takeUp(await asked.nth(0), fresh.verification)
  await Promise.all([fresh.verification.match(), sas.confirm()])
  await untilIt(fresh.verification, DONE)
  await soon(async () => expect(await status(fresh.achat)).toBe('unopened'))
  await fresh.achat.untilBobKnowsIt()
  await bob.sendTextMessage(roomId, 'new messages work')
  await reads(fresh.achat, roomId, 'new messages work')
  expect([fresh.verification.canJoin(), await status(fresh.achat)]).toEqual([false, 'unopened'])
})

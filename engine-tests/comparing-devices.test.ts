// Comparing emoji on two of Alice's own devices, which hands her keys to the new one: that whoever shouldn't gets nothing, and that nobody
// is left without a way to get them. What it says meanwhile is in src/features/devices.
import {VerificationPhase} from 'matrix-js-sdk/lib/crypto-api/index.js'
import {expect, it} from 'vitest'
import {deafen} from './accounts.ts'
import {type Achat, people, soon} from './achat.ts'
import {bothSayTheyMatch, type Device, DONE, emojiIn, FOREIGN_BACKUP, nowOf, pause, requestsTo, seesAsVerified, seesEmojiOf, stepIn, untilIt, untilTheySeeTheSame} from './comparing.ts'
import {post, untilHeard} from './shared.ts'

const at = (achat: Achat) => ({achat, id: achat.me.session.device_id, verification: achat.chat.verification})
const status = async ({engine, recovery}: Achat) => recovery.toEncryptionStatus(await engine.rpc.encryption.status())
const readsHistory = async ({chat, untilItHas}: Achat, roomId: string) => {
  await untilItHas(roomId)
  await soon(() => expect(chat.messages(roomId).map(({body}) => body)).toContain('written before achat existed'))
}

/** A new device of Alice's, without any keys, beside her other app. That one knows it: from a device that it hasn't heard of yet it drops every
 *  question, and a person doesn't ask that soon. */
const newcomer = async () => {
  const all = await people()
  const {phone: device, open} = all.another()
  const fresh = at(await open())
  await soon(() => expect(fresh.verification.canJoin()).toBe(true))
  const id = all.alice.getUserId()!
  await untilHeard(all.alice, 'the other app to know the new device', async () => (await all.alice.getCrypto()!.getUserDeviceInfo([id])).get(id)?.has(fresh.id))
  return {...all, device, fresh}
}
/** The engine drops a question from a device that it hasn't heard of yet (#921). */
const knows = ({engine}: Achat, userId: string, deviceId: string) =>
  soon(async () => expect((await engine.rpc.encryption.userSecurity({user_id: userId})).devices.map(({device_id}) => device_id)).toContain(deviceId))

/** The same, and her phone, which has the keys. */
const phoneAndNewcomer = async () => {
  const all = await newcomer()
  const {alice, phone, fresh} = all
  const old = at(await all.open())
  await old.achat.unlock()
  /** Secrets travel encrypted from device to device, and nobody writes a message meanwhile. */
  let keysSent = 0
  const heard = Promise.withResolvers<void>()
  phone.network.between = async (request, send) => {
    if (/\/sendToDevice\/m\.room\.encrypted/.test(request.url) && (await request.clone().text()).includes(fresh.id)) keysSent++
    const answer = await send(request)
    if (/\/sync\b/.test(request.url) && (await answer.clone().text()).includes('m.key.verification.mac')) heard.resolve()
    return answer
  }
  const rowOf = async () => (await old.achat.chat.devices.list()).devices.find(({id}) => id === fresh.id)
  await untilHeard(alice, 'the phone to know the new device', async () => (await rowOf())?.canVerify)
  await knows(fresh.achat, alice.getUserId()!, old.id)
  return {
    ...all, old, rowOf,
    keysSent: () => keysSent,
    /** The new device asks, and the phone hears it. */
    ask: async () => {
      await fresh.verification.join()
      await untilHeard(alice, 'the phone to be asked', () => old.verification.asked()?.canVerify)
    },
    /** Picks the new device on the phone, up to the emoji on both. */
    compare: async () => {
      await old.verification.start(fresh.id)
      await untilTheySeeTheSame(old.verification, fresh.verification)
    },
    /** Until the phone has it from the new device that the emoji match, so that only its own word is missing. */
    newOneSaysTheyMatch: async () => {
      await fresh.verification.match()
      await heard.promise
      await pause(200)
    },
    expectNothingGiven: async () => {
      await pause(300)
      expect(keysSent, 'keys sent').toBe(0)
      expect(await seesAsVerified(alice, alice.getUserId()!, fresh.id), 'signed').toBe(false)
      expect(fresh.verification.canJoin(), 'it can ask again').toBe(true)
    },
  }
}

/** Until it hears a request of somebody's. Begin it before that. */
const hears = ({engine}: Achat, from: string) => {
  let isHeard = false
  engine.onEvent(event => { if (event.type === 'verification' && event.user_id === from) isHeard = true })
  return () => soon(() => expect(isHeard, 'a request of theirs').toBe(true))
}

it('doesn’t answer another account, also not while a request is expected', async () => {
  const {bob, alice, old, fresh} = await phoneAndNewcomer()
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
  const {old, fresh, ask, expectNothingGiven} = await phoneAndNewcomer()
  await ask()
  old.verification.decline()
  await untilIt(fresh.verification, {step: 'waiting', asked: false})
  await expectNothingGiven()
  expect(old.verification.asked()).toBeNull()
})

it('gives nothing when the emoji differ, whatever the other side says, and warns on both', async () => {
  const {old, fresh, ask, compare, newOneSaysTheyMatch, expectNothingGiven} = await phoneAndNewcomer()
  await ask()
  await compare()
  await newOneSaysTheyMatch()
  await old.verification.differ()
  await Promise.all([old, fresh].map(({verification}) => untilIt(verification, {step: 'ended', why: 'different'})))
  await expectNothingGiven()
})

it('gives nothing when it’s called off after the other side said that they match', async () => {
  const {old, fresh, ask, compare, newOneSaysTheyMatch, expectNothingGiven} = await phoneAndNewcomer()
  await ask()
  await compare()
  await newOneSaysTheyMatch()
  old.verification.stop()
  await untilIt(fresh.verification, {step: 'ended', why: 'failed'})
  await expectNothingGiven()
})

it('gives nothing when it takes too long after this side said that they match', async () => {
  const {alice, fresh, expectNothingGiven} = await phoneAndNewcomer()
  const asked = requestsTo(alice)
  await fresh.verification.join()
  const request = await asked.nth(0)
  await request.accept()
  await seesEmojiOf(fresh.verification, await emojiIn(request))
  await fresh.verification.match()
  await request.cancel({code: 'm.timeout', reason: 'The verification process timed out.'})
  await untilIt(fresh.verification, {step: 'ended', why: 'failed'})
  await expectNothingGiven()
})

it('gets the keys from its second comparison if the end of the first one never came', async () => {
  const {roomId, phone, old, fresh, rowOf, keysSent, ask, compare} = await phoneAndNewcomer()
  const {between} = phone.network
  await ask()
  await compare()
  phone.network.between = async (request, send) => (stepIn(request) === 'done' ? Response.json({}) : between!(request, send))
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
  const {roomId, phone, old, fresh, ask, compare} = await phoneAndNewcomer()
  await ask()
  await compare()
  const sent: string[] = []
  phone.network.between = async (request, send) => {
    const step = stepIn(request)
    if (step === 'mac') await pause(1000) // the other's is here long before that, and then this one wants to send the end
    if (step) sent.push(step)
    return send(request)
  }
  await bothSayTheyMatch(old.verification, fresh.verification)
  expect(sent).toEqual(['mac', 'done'])
  await readsHistory(fresh.achat, roomId)
})

it('can start again after another app sent its last two messages in the wrong order, and gets the keys', async () => {
  const {alice, roomId, fresh} = await newcomer()
  const asked = requestsTo(alice)
  const {http} = alice
  const compare = async (nth: number) => {
    await fresh.verification.join()
    const request = await asked.nth(nth)
    await request.accept()
    const sas = await emojiIn(request)
    await seesEmojiOf(fresh.verification, sas)
    return sas
  }
  const first = await compare(0)
  const [send, confirmed, ended] = [http.authedRequest, Promise.withResolvers<void>(), Promise.withResolvers<void>()]
  http.authedRequest = (async (...sent: Parameters<typeof send>) => {
    const step = stepIn({url: sent[1]})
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
})

it('verifies the other device all the same if it’s called off once both said that they match, which gives it the keys', async () => {
  const {alice, roomId, phone, old, fresh, rowOf, ask, compare} = await phoneAndNewcomer()
  await ask()
  await compare()
  const [signing, goOn] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()]
  phone.network.between = async (request, send) => {
    if (/\/keys\/signatures\/upload/.test(request.url)) {
      signing.resolve()
      await goOn.promise
    }
    return send(request)
  }
  await Promise.all([old, fresh].map(({verification}) => verification.match()))
  await signing.promise
  expect(nowOf(old.verification)).toEqual({step: 'matched', isSlow: false})
  old.verification.stop()
  expect(await seesAsVerified(alice, alice.getUserId()!, fresh.id)).toBe(false)
  goOn.resolve()
  await untilHeard(alice, 'the signature', () => seesAsVerified(alice, alice.getUserId()!, fresh.id))
  await soon(async () => expect((await rowOf())?.verified).toBe(true))
  await untilIt(fresh.verification, DONE)
  await readsHistory(fresh.achat, roomId)
})

it('still gets to compare when both ask at the same moment', async () => {
  const {phone, device, old, fresh} = await phoneAndNewcomer()
  let asked = 0
  const count: NonNullable<Device['network']['between']> = async (request, send) => {
    if (stepIn(request) === 'request') asked++
    return send(request)
  }
  const both = [phone, device].map(one => ({one, hearAgain: deafen(one, count)}))
  await Promise.all([fresh.verification.join(), old.verification.start(fresh.id)])
  expect(asked).toBe(2)
  for (const {one, hearAgain} of both) {
    hearAgain()
    one.network.between = count
  }
  await untilTheySeeTheSame(old.verification, fresh.verification)
  expect(asked, 'only one of them asks again').toBe(3)
  await bothSayTheyMatch(old.verification, fresh.verification)
})

it('knows that it isn’t connected to the backup if the other device had no key for that', async () => {
  const {alice, bob, homeserver, roomId, fresh} = await newcomer()
  await post(`${homeserver}/_matrix/client/v3/room_keys/version`, alice.getAccessToken(), FOREIGN_BACKUP)
  const asked = requestsTo(alice)
  await fresh.verification.join()
  const request = await asked.nth(0)
  await request.accept()
  const sas = await emojiIn(request)
  await seesEmojiOf(fresh.verification, sas)
  await Promise.all([fresh.verification.match(), sas.confirm()])
  await untilIt(fresh.verification, DONE)
  await soon(async () => expect(await status(fresh.achat)).toBe('unopened'))
  await fresh.achat.untilItHas(roomId)
  await fresh.achat.untilBobKnowsIt()
  await bob.sendTextMessage(roomId, 'new messages work')
  await soon(() => expect(fresh.achat.chat.messages(roomId).map(({body}) => body)).toContain('new messages work'))
  expect([fresh.verification.canJoin(), await status(fresh.achat)]).toEqual([false, 'unopened'])
})

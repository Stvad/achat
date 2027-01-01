// For the tests in which two of Alice's own devices compare emoji.
import {expect} from 'vitest'
import {type Achat, pause, people, reads, soon} from './achat.ts'
import {isSigned, untilTheySeeTheSame} from './comparing.ts'
import {untilHeard, untilKnowsDevice} from './shared.ts'

const at = (achat: Achat) => ({achat, id: achat.me.session.device_id, verification: achat.chat.verification})
export const status = async ({engine, recovery}: Achat) => recovery.toEncryptionStatus(await engine.rpc.encryption.status())
/** Whether it has the key for reminders and the like, which other apps know nothing of. */
export const opensAccountData = async ({engine}: Achat) => (await engine.rpc.encryption.status()).account_data_key
export const readsHistory = (achat: Achat, roomId: string) => reads(achat, roomId, 'written before achat existed')

/** A new device of Alice's, without any keys, beside her other app. That one knows it: from a device that it hasn't heard of yet it drops every
 *  question, and a person doesn't ask that soon. */
export const withNewDevice = async () => {
  const all = await people()
  const {phone: device, open} = all.another()
  const fresh = at(await open())
  await soon(() => expect(fresh.verification.canJoin()).toBe(true))
  await untilKnowsDevice(all.alice, all.alice.getUserId()!, fresh.id)
  await fresh.achat.untilItHears()
  return {...all, device, fresh}
}
/** The engine drops a question from a device that it hasn't heard of yet (#921). */
export const knows = ({engine}: Achat, userId: string, deviceId: string) =>
  soon(async () => expect((await engine.rpc.encryption.userSecurity({user_id: userId})).devices.map(({device_id}) => device_id)).toContain(deviceId))

/** A new device of Alice's, and her phone, which has the keys. */
export const phoneAndNewDevice = async () => {
  const all = await withNewDevice()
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
      expect(await isSigned(alice, alice.getUserId()!, fresh.id), 'signed').toBe(false)
      expect(fresh.verification.canJoin(), 'it can ask again').toBe(true)
    },
  }
}

/** Until it hears a request of somebody's. Begin it before that. */
export const hears = ({engine}: Achat, from: string) => {
  let isHeard = false
  engine.onEvent(event => { if (event.type === 'verification' && event.user_id === from) isHeard = true })
  return () => soon(() => expect(isHeard, 'a request of theirs').toBe(true))
}

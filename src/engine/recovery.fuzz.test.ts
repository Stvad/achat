import fc from 'fast-check'
import {beforeEach, expect} from 'vitest'
import {createAnswers, fuzz, mostly} from '@/fuzz.testing'
import {Account} from './account.testing'
import {confirmKeySaved, createRecoveryKey, finishStartingOver, replaceRecoveryKey, startOver, unlockWithRecoveryKey} from './recovery'

// Three devices of one account, each doing something, while the server answers in any order or not at all.

const ME = '@me:x'
beforeEach(() => localStorage.clear())
const settle = () => new Promise(resolve => setImmediate(resolve))
/** The next request to answer, and whether it works out. */
const order = fc.array(fc.tuple(fc.nat(20), mostly), {maxLength: 60})
const act = fc.constantFrom(createRecoveryKey, replaceRecoveryKey)

/** Runs all three at once, on devices of which some have the keys already. Before and after, the network is fine. */
const together = async (account: Account, acts: readonly (typeof createRecoveryKey)[], unlocked: number, answers: readonly (readonly [number, boolean])[]) => {
  const network = createAnswers()
  let online = true
  const devices = acts.map(() => account.device(() => (online ? Promise.resolve() : network.later(() => {}))))
  for (const {engine} of devices.slice(0, unlocked)) await unlockWithRecoveryKey(engine, 'from before')
  online = false
  const keys = Promise.all(acts.map((run, i) => run(devices[i].engine, ME).catch(() => null)))
  for (const [pick, ok] of answers) {
    network.answer(pick, ok)
    await settle()
  }
  await network.answerAll(settle)
  const made = await keys
  online = true
  return devices.map((device, i) => ({device, key: made[i]}))
}

fuzz('keys that an account has are never replaced, whatever the devices and the server do', 60,
  fc.asyncProperty(fc.tuple(act, act, act), order, fc.boolean(), async (acts, answers, replaceable) => {
    const account = Account.complete()
    account.replaceable = replaceable
    const {identity, backup} = account
    await together(account, acts, 2, answers)
    expect([account.identity === identity, account.backup === backup, account.opens(account.stored!.key)]).toEqual([true, true, true])
  }))

fuzz('a key counts as saved only if it opens the account, and a new account always gets there', 80,
  fc.asyncProperty(order, async answers => {
    const account = new Account()
    const results = await together(account, [createRecoveryKey, createRecoveryKey, createRecoveryKey], 0, answers)
    let works = false
    for (const {device, key} of results) {
      if (key === null) continue
      const confirmed = await confirmKeySaved(device.engine, ME).then(() => true, () => false)
      expect(confirmed).toBe(account.opens(key))
      works ||= confirmed
    }
    if (works) return
    const {engine} = results[0].device
    const key = await createRecoveryKey(engine, ME).catch(async () => {
      const step = await startOver(engine, ME)
      return step.step === 'done' ? step.recovery_key : finishStartingOver(engine, ME, 'right')
    })
    expect(account.opens(key)).toBe(true)
  }))

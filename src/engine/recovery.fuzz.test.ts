import fc from 'fast-check'
import {beforeEach, expect, vi} from 'vitest'
import {createAnswers, fuzz, mostly} from '@/fuzz.testing'
import {Account} from './account.testing'
import {confirmKeySaved, createRecoveryKey, finishStartingOver, replaceRecoveryKey, startOver, unlockWithRecoveryKey} from './recovery'

// Three devices of one account, each doing something, while the server answers in any order or not at all.

beforeEach(() => localStorage.clear())
const settle = () => new Promise(resolve => setImmediate(resolve))
/** The next request to answer, and whether it works out. */
const order = fc.array(fc.tuple(fc.nat(20), mostly), {maxLength: 60})
type Act = typeof createRecoveryKey

/** Runs all at once, on devices of which some have the keys already. Before and after, the network is fine. */
const together = async (account: Account, acts: readonly Act[], unlocked: number, answers: readonly (readonly [number, boolean])[]) => {
  vi.stubGlobal('fetch', account.fetch)
  const network = createAnswers()
  let online = true
  const key = unlocked ? await account.setUpElsewhere() : ''
  const devices = acts.map(() => account.device(() => (online ? Promise.resolve() : network.later(() => {}))))
  for (const {me} of devices.slice(0, unlocked)) await unlockWithRecoveryKey(me.engine, key)
  const before = {identity: account.identity, backup: account.backup}
  online = false
  const keys = Promise.all(acts.map((run, i) => run(devices[i].me).catch(() => null)))
  for (const [pick, ok] of answers) {
    network.answer(pick, ok)
    await settle()
  }
  await network.answerAll(settle)
  online = true
  const made = await keys
  return {before, results: devices.map(({me}, i) => ({me, key: made[i]}))}
}

/** The rule that matters to the person: they are told that a key is saved exactly when it opens the account. */
const confirmAll = async (account: Account, results: Awaited<ReturnType<typeof together>>['results']) => {
  let works = false
  for (const {me, key} of results) {
    if (key === null) continue
    const confirmed = await confirmKeySaved(me, key).then(() => true, () => false)
    expect(confirmed).toBe(account.opens(key))
    works ||= confirmed
  }
  return works
}

const act = fc.constantFrom<Act>(createRecoveryKey, replaceRecoveryKey)
fuzz('keys that an account has are never replaced, whatever the devices and the server do', 30,
  fc.asyncProperty(fc.tuple(act, act, act), order, fc.boolean(), async (acts, answers, replaceable) => {
    const account = new Account()
    account.replaceable = replaceable
    const {before, results} = await together(account, acts, 2, answers)
    expect([account.identity === before.identity, account.backup === before.backup]).toEqual([true, true])
    await confirmAll(account, results)
  }))

fuzz('a new account always gets to a key that works', 40,
  fc.asyncProperty(order, async answers => {
    const account = new Account()
    const {results} = await together(account, [createRecoveryKey, createRecoveryKey, createRecoveryKey], 0, answers)
    if (await confirmAll(account, results)) return
    const {me} = results[0]
    const key = await createRecoveryKey(me).catch(async () => {
      const step = await startOver(me)
      return step.step === 'done' ? step.recovery_key : finishStartingOver(me, 'right')
    })
    await confirmKeySaved(me, key)
    expect(account.opens(key)).toBe(true)
  }))

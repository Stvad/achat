import fc from 'fast-check'
import {beforeEach, expect, vi} from 'vitest'
import {createAnswers, fuzz, mostly} from '@/fuzz.testing'
import {Account} from './account.testing'
import {cancelStartingOver, confirmKeySaved, createRecoveryKey, finishStartingOver, replaceRecoveryKey, startOver, turnOnBackup, unlockWithRecoveryKey} from './recovery'
import {isKeyUnsaved, noteUnsavedKey} from './unsavedKey'

// Three devices of one account, each doing something, while the server answers in any order or not at all.

// The server here never looks at it. Real ones all end 30 seconds later, hundreds of thousands at once, and happy-dom searches
// its whole list for each. On GitHub that takes up to a minute, in which nothing else goes on.
AbortSignal.timeout = () => new AbortController().signal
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
  for (const {me} of devices.slice(0, unlocked)) await unlockWithRecoveryKey(me, key)
  const before = {identity: account.identity, backup: account.backup}
  online = false
  const keys = Promise.all(acts.map((run, i) => run(devices[i].me).catch(() => null)))
  for (const [pick, ok] of answers) {
    network.answer(pick, ok)
    await settle()
  }
  const made = await network.answerUntil(keys, settle)
  online = true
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

/** Two or three devices that hold the recovery key turn the backup on at once, after another app replaced it.
 *  They wait for each other longer than a server takes to answer, each for another time. */
const turnOnTogether = async (count: number, picks: readonly number[], waits: readonly number[]) => {
  const waiting = [...waits]
  vi.spyOn(Math, 'random').mockImplementation(() => waiting.shift() ?? 0)
  vi.useFakeTimers({toFake: ['setTimeout']})
  const account = new Account()
  vi.stubGlobal('fetch', account.fetch)
  const key = await account.setUpElsewhere()
  account.backup = {}
  const network = createAnswers()
  const devices = Array.from({length: count}, () => account.device(() => network.later(() => {})))
  const told = Promise.all(devices.map(({me}) => turnOnBackup(me, key).then(() => true, () => false)))
  for (const pick of picks) {
    network.answer(pick, true)
    await settle()
  }
  // The waits come last, once nobody else asks for anything.
  let quiet = 0
  const result = await network.answerUntil(told, async () => {
    await settle() // or a device that just got its answer would count as quiet
    quiet = network.isOpen() ? 0 : quiet + 1
    if (quiet > 5 && vi.getTimerCount()) vi.advanceTimersToNextTimer()
  })
  vi.useRealTimers()
  vi.restoreAllMocks()
  return {account, key, told: result}
}

/** Far enough apart that no two end in the same millisecond. Devices that do can be told to try again. */
const differentWaits = fc.uniqueArray(fc.nat(99), {minLength: 3, maxLength: 3}).map(waits => waits.map(wait => wait / 100))
const manyAnswers = fc.array(fc.nat(20), {maxLength: 90, size: 'max'})
fuzz('the recovery key opens the backup after several devices turned it on, in whatever order the server answers', 60,
  fc.asyncProperty(fc.integer({min: 1, max: 3}), manyAnswers, differentWaits, async (count, picks, waits) => {
    const {account, key, told} = await turnOnTogether(count, picks, waits)
    expect(told).toEqual(told.map(() => true))
    expect(account.opens(key)).toBe(true)
  }))

fuzz('a key doesn’t count as unsaved when nothing changed, and does when it may not open the backup', 60,
  fc.asyncProperty(fc.constantFrom('replaced', 'off', 'fine'), fc.constantFrom('turn on', 'start over'), fc.boolean(), fc.boolean(), order, async (backup, act, wasUnsaved, replaceable, answers) => {
    localStorage.clear()
    const account = new Account()
    vi.stubGlobal('fetch', account.fetch)
    const network = createAnswers()
    let online = true
    const key = await account.setUpElsewhere()
    const {me} = account.device(() => (online ? Promise.resolve() : network.later(() => {})))
    if (act === 'turn on') await unlockWithRecoveryKey(me, key)
    if (backup === 'replaced') account.backup = {}
    account.isBackupOff = backup === 'off'
    account.replaceable = replaceable // without a password
    if (wasUnsaved) noteUnsavedKey('@me:x')
    online = false
    const opened = account.opens(key)
    const works = act === 'turn on' ? turnOnBackup(me, key).then(() => true, () => false)
      // If it fails, the server may have replaced the keys all the same. If it worked, there's a new recovery key.
      : startOver(me).then(({step}) => (step === 'done' ? null : cancelStartingOver(me).then(() => false)), () => null)
    for (const [pick, ok] of answers) {
      network.answer(pick, ok)
      await settle()
    }
    const outcome = await network.answerUntil(works, settle)
    // Whether the key opens the reminders, too, is asked twice. If both answers get lost, it goes on counting as unsaved.
    const mayStayUnsaved = wasUnsaved && answers.filter(([, ok]) => !ok).length > 1
    if (outcome) expect([account.opens(key), isKeyUnsaved('@me:x') && !mayStayUnsaved]).toEqual([true, false])
    else if (outcome === null) expect(!opened || account.opens(key) || isKeyUnsaved('@me:x')).toBe(true)
    else if (opened) expect([account.opens(key), isKeyUnsaved('@me:x')]).toEqual([true, wasUnsaved])
  }))

fuzz('a key that this device may have put out of use counts as unsaved, whatever fails and whatever another app does meanwhile', 100,
  fc.asyncProperty(fc.array(fc.constantFrom('works', 'works', 'works', 'works', 'fails', 'another backup', 'another backup and its key'), {minLength: 1, maxLength: 40, size: 'max'}), async happenings => {
    localStorage.clear()
    vi.useFakeTimers({toFake: ['setTimeout']})
    const account = new Account()
    vi.stubGlobal('fetch', account.fetch)
    const key = await account.setUpElsewhere()
    const [id] = Object.keys(account.secrets.backup)
    account.backup = {}
    let kept = account.secrets.backup[id]
    let at = 0
    const {me} = account.device(async () => {
      const happens = happenings[at++]
      if (happens === 'fails') throw new Error('it failed')
      if (happens?.startsWith('another')) {
        account.backup = {}
        if (happens.endsWith('its key')) kept = account.secrets.backup[id] = account.backup
      }
    })
    let works: boolean | undefined
    void turnOnBackup(me, key).then(() => { works = true }, () => { works = false })
    while (works === undefined) {
      await settle()
      if (vi.getTimerCount()) vi.advanceTimersToNextTimer()
    }
    vi.useRealTimers()
    const isUnsaved = isKeyUnsaved('@me:x')
    if (works) expect(isUnsaved).toBe(false)
    else if (account.secrets.backup[id] !== kept && !account.opens(key)) expect(isUnsaved).toBe(true)
  }))

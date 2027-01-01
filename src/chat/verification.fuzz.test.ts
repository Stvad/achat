import fc from 'fast-check'
import {expect, vi} from 'vitest'
import {signingKeys} from '@/engine/status.testing'
import {createAnswers, fuzz, mostly} from '@/fuzz.testing'
import type {ChatCore} from './core'
import {fakeEngine} from './engine.testing'
import {createVerification} from './verification'

// Whatever the server, other devices and strangers send, in any order, and however slowly the engine
// answers: a device with the keys accepts nothing, and nothing is confirmed that the person didn't see. The
// engine itself is trusted: which requests are this device's own, and what each compares, are as they are.

const ME = '@me:x'
const phase = fc.constantFrom('requested', 'requested', 'requested', 'waiting', 'choose', 'choose', 'compare', 'compare', 'compare', 'confirmed', 'done', 'cancelled', 'accepted_elsewhere')
const statusOf = (verification: string, isAllHere: boolean, {self_signing = isAllHere, backup_unlocked = isAllHere, account_data_key = isAllHere} = {}) =>
  ({verification, backup_unlocked, account_data_key, signing_keys: {...signingKeys(isAllHere), self_signing}})
const [HOLDS, NEEDS, SIGNED] = [statusOf('verified', true), statusOf('unverified', false), statusOf('verified', false)]
/** Verified, and with something to give away, but not all of it. */
const PARTS = [statusOf('verified', false, {self_signing: true}), statusOf('verified', false, {backup_unlocked: true}), statusOf('verified', false, {account_data_key: true})]
/** Whoever is verified may be given the keys, so only a device without any may take part when another one asks. */
const hasNothing = (one: ReturnType<typeof statusOf>) => one === NEEDS || one === SIGNED
const step = fc.oneof(
  // The comparison that is under way goes on as it should.
  {weight: 5, arbitrary: fc.record({act: fc.constant('go on' as const), by: fc.integer({min: 1, max: 4})})},
  {weight: 2, arbitrary: fc.record({act: fc.constant('another asks' as const)})},
  {weight: 2, arbitrary: fc.record({act: fc.constant('match' as const)})},
  // The engine calls off two requests that are open at once, or refuses the newer one for that. It can go on so.
  {weight: 2, arbitrary: fc.record({act: fc.constant('cross' as const), refuses: fc.array(fc.boolean(), {minLength: 1, maxLength: 5})})},
  // As the screen offers it, also once more while the last one is on its way.
  {weight: 3, arbitrary: fc.record({act: fc.constant('ask' as const)})},
  // Of the request before the newest.
  {weight: 2, arbitrary: fc.record({act: fc.constant('late news' as const), by: fc.integer({min: 1, max: 3})})},
  {weight: 3, arbitrary: fc.record({act: fc.constant('hear' as const), phase, id: fc.constantFrom('newest', 'newest', 'newest', 'mine0', 'mine1', 'mine2', 'a', 'b'), user: fc.constantFrom(ME, ME, ME, '@else:x'), self: mostly})},
  {weight: 3, arbitrary: fc.record({act: fc.constantFrom('start' as const, 'join' as const, 'match' as const, 'match' as const, 'differ' as const, 'stop' as const, 'decline' as const)})},
  {weight: 5, arbitrary: fc.record({act: fc.constant('answer' as const), pick: fc.nat(5), ok: mostly})},
  {weight: 2, arbitrary: fc.record({act: fc.constant('keys' as const), status: fc.constantFrom(HOLDS, NEEDS, SIGNED, ...PARTS, statusOf('unverified', true), statusOf('unknown', false))})},
)

fuzz('nobody can bring a device to hand over its keys', 3000, fc.asyncProperty(fc.constantFrom(HOLDS, NEEDS, SIGNED, ...PARTS, statusOf('unknown', false)), fc.array(step, {maxLength: 30, size: 'max'}), async (first, steps) => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  const {later, answer, answerAll} = createAnswers()
  const settle = async () => { for (let i = 0; i < 12; i++) await Promise.resolve() }
  let status = first
  /** All keys came to a device that lacked them. */
  let hasGotKeys = false
  /** How many requests the engine was given, by this device and by others. */
  let [sent, theirs] = [0, 0]
  /** Since somebody last pressed something for it. */
  let asked = 0
  /** What each request compares, and what the person says matches. */
  const numberOf = (id: string) => (id.startsWith('mine') ? Number(id.slice(4)) + 10 : id.length > 1 ? Number(id.slice(6)) + 1000 : id.charCodeAt(0))
  let said: number | null = null
  const [calledOff, confirmed, begun] = [new Set<string>(), new Set<string>(), new Set<string>()]
  /** The engine tells of a request only once it has taken it, though perhaps before it answers, and never of one that it refuses. */
  const [told, refused] = [new Set<string>(), new Set<string>()]
  /** The one under way, by the engine, and how far it is. */
  let going = null as {id: string; at: number} | null
  /** From "Use another device" until it's left. */
  let open = false
  const fromElsewhere = new Set<string>()
  /** Collected, because the code under test would catch what is thrown in a call. */
  const broken: string[] = []
  const must = (rule: string, holds: boolean) => void (holds || broken.push(rule))
  const {engine, emit} = fakeEngine({encryption: {
    status: async () => status, keyBackupStatus: async () => ({can_restore: status.backup_unlocked}),
    requestVerification: ({device_id}: {device_id?: string}) => {
      must('only a device without the keys asks everyone', device_id !== undefined || hasNothing(status))
      must('only a device with the keys picks one', device_id === undefined || status === HOLDS)
      must('nobody is asked more than three times', ++asked <= 3)
      const id = `mine${sent++}`
      going = {id, at: 0}
      return later(() => id).catch(() => {
        if (told.has(id)) return id
        refused.add(id)
        throw new Error('cancelled on creation by another ongoing request')
      })
    },
    acceptVerification: ({user_id, flow_id}: {user_id: string; flow_id: string}) => {
      must('a device with any of the keys accepts nothing', hasNothing(status))
      must('nothing is accepted unless the person waits for it', open)
      must('only a request from another device of the same account is accepted', user_id === ME && fromElsewhere.has(flow_id))
      going = {id: flow_id, at: 1}
      return later(() => null)
    },
    startSasVerification: ({flow_id}: {flow_id: string}) => {
      must('a comparison begins once', !begun.has(flow_id))
      begun.add(flow_id)
      return later(() => null)
    },
    confirmVerification: ({flow_id}: {flow_id: string}) => {
      must('only the person confirms, and only what is on the screen', said !== null && said === numberOf(flow_id))
      must('nothing is confirmed that was called off', !calledOff.has(flow_id))
      confirmed.add(flow_id)
      return later(() => null)
    },
    cancelVerification: ({flow_id}: {flow_id: string}) => {
      calledOff.add(flow_id)
      return later(() => null)
    },
  }})
  const verification = createVerification({engine, userId: ME, changed: async () => {}, onDispose: () => {}} as unknown as ChatCore)
  await settle()
  const tell = (id: string, phase: string, {user = ME, self = true} = {}) => {
    if (refused.has(id)) return
    told.add(id)
    const byUs = id.startsWith('mine')
    if (phase === 'requested' && user === ME && self && !byUs) fromElsewhere.add(id)
    emit({type: 'verification', user_id: user, flow_id: id, state: {phase, is_self: self, initiated_by_us: byUs, can_compare: self, emojis: [], decimals: [numberOf(id), 0, 0], reason: 'The user cancelled the verification.'}})
  }
  const holds = () => status === HOLDS
  for (const step of steps) {
    const now = step.act === 'ask' ? {act: holds() ? 'start' as const : 'join' as const} : step
    const shown = verification.current()
    said = now.act === 'match' && shown?.step === 'compare' ? shown.numbers[0] : null
    if (now.act === 'join') open = true
    if (now.act === 'start' || now.act === 'join') asked = 0
    if (now.act === 'stop' || (now.act === 'start' && holds())) open = false
    if (now.act === 'hear') {
      const id = now.id === 'newest' ? `mine${sent - 1}` : now.id
      if (id.startsWith('mine') && (sent === 0 || Number(id.slice(4)) >= sent)) continue
      tell(id, now.phase, {user: now.user, self: now.self})
    } else if (now.act === 'cross') {
      for (const refuses of now.refuses) {
        answer(0, !refuses)
        await settle()
        if (sent > 0 && !refuses) tell(`mine${sent - 1}`, 'cancelled')
        await settle()
      }
    } else if (now.act === 'another asks') tell(`theirs${theirs++}`, 'requested')
    else if (now.act === 'late news') {
      if (sent > 1) ['requested', 'choose', 'compare'].slice(0, now.by).forEach(phase => tell(`mine${sent - 2}`, phase))
    }
    else if (now.act === 'go on') {
      for (let i = 0; i < now.by && going && !calledOff.has(going.id); i++) {
        const phase = ['requested', 'choose', 'compare', 'done'][going.at++]
        if (phase === 'done' && !confirmed.has(going.id)) going.at--
        else if (phase) tell(going.id, phase)
        await settle()
      }
    } else if (now.act === 'keys') {
      // A status from the engine may be late, but only what it said counts.
      emit({type: 'encryption_status', status: now.status})
      if (hasNothing(status) || PARTS.includes(status)) hasGotKeys ||= now.status === HOLDS
      status = now.status
    } else if (now.act === 'answer') answer(now.pick, now.ok)
    else if (now.act === 'stop' || now.act === 'decline') verification[now.act]()
    else void verification[now.act]('PHONE').catch(() => {})
    await settle()
    const seen = verification.current()
    must('no emoji are shown of a request that was called off', seen?.step !== 'compare' || ![...calledOff].some(id => numberOf(id) === seen.numbers[0]))
    must('nothing counts as verified that nobody confirmed', seen?.step !== 'done' || confirmed.size > 0 || hasGotKeys)
    if (now.act === 'stop') expect(verification.current()).toBeNull()
    if (now.act === 'match') expect(verification.current()?.step).not.toBe('compare')
  }
  verification.stop()
  await answerAll(settle)
  expect(verification.current()).toBeNull()
  expect(broken).toEqual([])
  warn.mockRestore()
}))

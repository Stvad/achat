import fc from 'fast-check'
import {expect, vi} from 'vitest'
import {createAnswers, fuzz, mostly} from '@/fuzz.testing'
import type {ChatApi} from './api'
import type {ChatCore} from './core'
import {fakeEngine} from './engine.testing'
import {createIdentities} from './identities'
import {createVerifyPerson} from './verifyPerson'

// Whatever the server and other people send, in any order, and however slowly the engine answers: nobody looks
// verified unless the engine says so, and nothing is asked, accepted or confirmed that the person here didn't choose.

const [ME, ANN, BEA, ELSE] = ['@me:x', '@ann:x', '@zoe:x', '@else:x']
const person = fc.constantFrom(ANN, ANN, BEA)
const phase = fc.constantFrom('requested', 'requested', 'choose', 'choose', 'compare', 'compare', 'compare', 'confirmed', 'done', 'done', 'cancelled', 'accepted_elsewhere')
const step = fc.oneof(
  {weight: 4, arbitrary: fc.record({act: fc.constant('hear' as const), phase, id: fc.constantFrom('mine', 'mine', 'mine', 'mine0', 'a', 'b'), user: fc.constantFrom(ANN, ANN, ANN, BEA, ELSE, ME), byUs: fc.boolean(), number: fc.nat(3)})},
  {weight: 2, arbitrary: fc.record({act: fc.constant('start' as const), user: person})},
  {weight: 3, arbitrary: fc.record({act: fc.constantFrom('match' as const, 'match' as const, 'match' as const, 'differ' as const, 'stop' as const, 'decline' as const)})},
  {weight: 1, arbitrary: fc.record({act: fc.constant('wait' as const), ms: fc.constantFrom<number>(300, 8000)})},
  {weight: 3, arbitrary: fc.record({act: fc.constant('answer' as const), pick: fc.nat(5), ok: mostly})},
  {weight: 2, arbitrary: fc.record({act: fc.constant('trust' as const), user: person, verification: fc.constantFrom('verified', 'unverified', 'unknown'), broken: fc.boolean()})},
  // All in order is too rare to come about by itself.
  {weight: 1, arbitrary: fc.record({act: fc.constant('whole' as const), user: person, isSigned: mostly})},
  {weight: 1, arbitrary: fc.record({act: fc.constant('keys' as const), has: fc.integer({min: 0, max: 9}).map(n => n > 0)})},
)

type Step = typeof step extends fc.Arbitrary<infer One> ? One : never
type Heard = Extract<Step, {act: 'hear'}>
const inFull = (step: Step): Exclude<Step, {act: 'whole'}>[] => {
  if (step.act !== 'whole') return [step]
  const {user, isSigned} = step
  const hear = (phase: Heard['phase']): Heard => ({act: 'hear', phase, id: 'mine', user, byUs: true, number: 1})
  const answers = Array.from({length: 4}, () => ({act: 'answer' as const, pick: 0, ok: true}))
  const wait = {act: 'wait' as const, ms: 300}
  const untilGivenUp = Array.from({length: 5}, () => [{...wait, ms: 8000}, ...answers]).flat()
  return [
    {act: 'stop'}, ...answers, ...answers, {act: 'start', user}, ...answers, wait, ...answers, hear('requested'), hear('compare'), {act: 'match'}, ...answers,
    {act: 'trust', user, verification: isSigned ? 'verified' : 'unverified', broken: false}, hear('done'), ...answers, ...(isSigned ? [wait, ...answers] : untilGivenUp),
  ]
}

fuzz('nobody comes to look verified by what they send', 500, fc.asyncProperty(fc.array(step, {maxLength: 60, size: 'max'}), async steps => {
  vi.useFakeTimers()
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  const {later, answer, answerAll} = createAnswers()
  const settle = async () => { for (let i = 0; i < 20; i++) await Promise.resolve() }
  let hasKeys = true
  let asked = 0
  const status = () => (hasKeys ? {verification: 'verified', cross_signing_ready: true, recovery: 'enabled'} : {verification: 'unverified', cross_signing_ready: false, recovery: 'incomplete'})
  const engineSays = new Map<string, {verification: string; broken: boolean}>()
  /** Everything the engine ever answered about someone since they last were not verified. */
  const wasVerified = new Set<string>()
  /** Whom the person here chose, until they leave. */
  let chosen: string | null = null
  /** What each request compares, as the engine told first, and what the person says matches. */
  const real = new Map<string, number>()
  let said: {user: string; number: number} | null = null
  const theirs = new Set<string>()
  const broken: string[] = []
  const must = (rule: string, holds: boolean) => void (holds || broken.push(rule))
  const {engine, emit} = fakeEngine({encryption: {
    status: async () => status(),
    userSecurity: ({user_id}: {user_id: string}) => {
      const now = engineSays.get(user_id)
      if (now?.verification === 'verified' && !now.broken) wasVerified.add(user_id)
      return later(() => ({verification: now?.verification ?? 'unverified', verification_violation: now?.broken ?? false, devices: []}))
    },
    requestVerification: ({user_id}: {user_id: string}) => {
      must('only with the keys is anyone asked', hasKeys)
      must('only who was chosen is asked', user_id === chosen)
      return later(() => `mine${asked++}`).catch(() => { throw new Error('cancelled on creation by another ongoing request') })
    },
    acceptVerification: ({user_id, flow_id}: {user_id: string; flow_id: string}) => {
      must('only with the keys is anything accepted', hasKeys)
      must('only who was chosen is accepted, and only what they sent', user_id === chosen && theirs.has(user_id + flow_id))
      return later(() => null)
    },
    startSasVerification: ({user_id}: {user_id: string}) => {
      must('emoji only with who was chosen', user_id === chosen)
      return later(() => null)
    },
    confirmVerification: ({user_id, flow_id}: {user_id: string; flow_id: string}) => {
      must('only the person confirms, and only what is on the screen', said !== null && said.user === user_id && said.number === real.get(user_id + flow_id))
      return later(() => null)
    },
    cancelVerification: () => later(() => null),
  }, messages: {sendRawEvent: () => later(() => null)}})
  const rooms = [ANN, BEA].map(id => ({room_id: `!${id}`, state: 'joined', is_direct: true, direct_targets: [id]}))
  const core = {engine, userId: ME, rooms: () => rooms, changed: async () => {}, onGap: () => {}, onDispose: () => {}} as unknown as ChatCore
  const identities = createIdentities(core, () => false)
  const verify = createVerifyPerson(core, {identities, joining: {direct: (id: string) => later(() => `!${id}`)}} as unknown as Pick<ChatApi, 'identities' | 'joining'>)
  await settle()
  for (const each of steps.flatMap(inFull)) {
    // Most of what happens is about the last request from here.
    const now = each.act === 'hear' && each.id === 'mine' ? {...each, id: `mine${Math.max(0, asked - 1)}`} : each
    const shown = verify.current()
    said = now.act === 'match' && shown?.now.step === 'compare' ? {user: shown.personId, number: shown.now.numbers[0]} : null
    if (now.act === 'hear') {
      if (now.phase === 'requested' && !now.byUs) theirs.add(now.user + now.id)
      if (now.phase === 'compare' && !real.has(now.user + now.id)) real.set(now.user + now.id, now.number)
      // The engine tells the same numbers every time.
      const number = real.get(now.user + now.id) ?? 0
      emit({type: 'verification', user_id: now.user, flow_id: now.id, state: {phase: now.phase, is_self: false, initiated_by_us: now.byUs, can_compare: true, emojis: [], decimals: [number, 0, 0], reason: ''}})
    } else if (now.act === 'keys') {
      hasKeys = now.has
      if (!hasKeys) chosen = null
      emit({type: 'encryption_status', status: status()})
    } else if (now.act === 'trust') engineSays.set(now.user, now)
    else if (now.act === 'answer') answer(now.pick, now.ok)
    else if (now.act === 'wait') await vi.advanceTimersByTimeAsync(now.ms)
    else if (now.act === 'start') {
      if (hasKeys) chosen = now.user
      verify.start(now.user).catch(() => {})
    } else if (now.act === 'stop') {
      chosen = null
      verify.stop()
    } else if (now.act === 'decline') verify.decline()
    else void verify[now.act]()
    await settle()
    const after = verify.current()
    if (after) must('the screen is about who was chosen', after.personId === chosen)
    if (after?.now.step === 'done') must('done only when the engine counts them as verified', wasVerified.has(after.personId))
    for (const id of [ANN, BEA]) if (identities.of(id)?.trust === 'verified') must('verified only by the engine’s word', wasVerified.has(id))
    must('a stranger isn’t worth a question', verify.asked()?.personId !== ELSE)
    if (!hasKeys) must('nothing goes on without keys', after === null)
  }
  verify.stop()
  await answerAll(settle)
  expect(broken).toEqual([])
  warn.mockRestore()
  vi.useRealTimers()
}))

import fc from 'fast-check'
import {expect, vi} from 'vitest'
import {createAnswers, fuzz, mostly} from '@/fuzz.testing'
import type {ChatCore} from './core'
import {fakeEngine} from './engine.testing'
import {createVerification} from './verification'

// Whatever the server, other devices and strangers send, in any order, and however slowly the engine
// answers: a device with the keys accepts nothing, and nothing is confirmed that the person didn't see.

const ME = '@me:x'
const phase = fc.constantFrom('requested', 'requested', 'requested', 'waiting', 'choose', 'choose', 'compare', 'compare', 'compare', 'confirmed', 'done', 'cancelled', 'accepted_elsewhere')
const step = fc.oneof(
  {weight: 3, arbitrary: fc.record({act: fc.constant('hear' as const), phase, id: fc.constantFrom('mine0', 'mine1', 'mine2', 'a', 'b'), user: fc.constantFrom(ME, ME, ME, '@else:x'), self: mostly, byUs: fc.boolean()})},
  {weight: 3, arbitrary: fc.record({act: fc.constantFrom('start' as const, 'join' as const, 'match' as const, 'match' as const, 'differ' as const, 'stop' as const, 'decline' as const)})},
  {weight: 2, arbitrary: fc.record({act: fc.constant('answer' as const), pick: fc.nat(5), ok: mostly})},
  {weight: 1, arbitrary: fc.record({act: fc.constant('keys' as const), status: fc.constantFrom({verification: 'verified', cross_signing_ready: true}, {verification: 'unverified', cross_signing_ready: false}, {verification: 'unknown', cross_signing_ready: false}, {verification: 'verified', cross_signing_ready: false})})},
)

fuzz('nobody can bring a device to hand over its keys', 1500, fc.asyncProperty(fc.array(step, {maxLength: 30}), async steps => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  const {later, answer, answerAll} = createAnswers()
  const settle = async () => { for (let i = 0; i < 12; i++) await Promise.resolve() }
  let status = {verification: 'unknown', cross_signing_ready: false}
  let asked = 0
  /** Requests with emoji, and whether the person says that those on the screen match. */
  const seen = new Set<string>()
  let said: 'match' | null = null
  const fromElsewhere = new Set<string>()
  /** Collected, because the code under test would catch what is thrown in a call. */
  const broken: string[] = []
  const must = (rule: string, holds: boolean) => void (holds || broken.push(rule))
  const {engine, emit} = fakeEngine({encryption: {
    status: async () => status,
    requestVerification: ({device_id}: {device_id?: string}) => {
      must('only a device without the keys asks everyone', device_id !== undefined || status.verification === 'unverified')
      must('only a device with the keys picks one', device_id === undefined || (status.verification === 'verified' && status.cross_signing_ready))
      return later(() => `mine${asked++}`)
    },
    acceptVerification: ({user_id, flow_id}: {user_id: string; flow_id: string}) => {
      must('a device with the keys accepts nothing', status.verification === 'unverified')
      must('only a request from another device of the same account is accepted', user_id === ME && fromElsewhere.has(flow_id))
      return later(() => null)
    },
    startSasVerification: () => later(() => null),
    confirmVerification: ({flow_id}: {flow_id: string}) => {
      must('only the person confirms, and only what is on the screen', said === 'match' && seen.has(flow_id))
      return later(() => null)
    },
    cancelVerification: () => later(() => null),
  }})
  const verification = createVerification({engine, userId: ME, changed: async () => {}, onDispose: () => {}} as unknown as ChatCore)
  await settle()
  for (const now of steps) {
    said = now.act === 'match' && verification.current()?.step === 'compare' ? 'match' : null
    if (now.act === 'hear') {
      if (now.phase === 'requested' && now.user === ME && now.self && !now.byUs) fromElsewhere.add(now.id)
      if (now.phase === 'compare' && now.user === ME) seen.add(now.id)
      emit({type: 'verification', user_id: now.user, flow_id: now.id, state: {phase: now.phase, is_self: now.self, initiated_by_us: now.byUs, can_compare: now.self, emojis: [], decimals: [1, 2, 3], reason: ''}})
    } else if (now.act === 'keys') {
      // A status from the engine may be late, but only what it said counts.
      emit({type: 'encryption_status', status: now.status})
      status = now.status
    } else if (now.act === 'answer') answer(now.pick, now.ok)
    else if (now.act === 'stop' || now.act === 'decline') verification[now.act]()
    else void verification[now.act]('PHONE').catch(() => {})
    await settle()
    if (now.act === 'stop') expect(verification.current()).toBeNull()
    if (now.act === 'match') expect(verification.current()?.step).not.toBe('compare')
  }
  verification.stop()
  await answerAll(settle)
  expect(verification.current()).toBeNull()
  expect(broken).toEqual([])
  warn.mockRestore()
}))

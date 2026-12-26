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
  {weight: 3, arbitrary: fc.record({act: fc.constant('hear' as const), phase, id: fc.constantFrom('mine', 'mine', 'mine', 'mine0', 'a', 'b'), user: fc.constantFrom(ME, ME, ME, '@else:x'), self: mostly, byUs: fc.boolean(), number: fc.nat(3)})},
  {weight: 3, arbitrary: fc.record({act: fc.constantFrom('start' as const, 'join' as const, 'match' as const, 'match' as const, 'differ' as const, 'stop' as const, 'decline' as const)})},
  {weight: 2, arbitrary: fc.record({act: fc.constant('answer' as const), pick: fc.nat(5), ok: mostly})},
  {weight: 1, arbitrary: fc.record({act: fc.constant('keys' as const), status: fc.constantFrom({verification: 'verified', cross_signing_ready: true}, {verification: 'unverified', cross_signing_ready: false}, {verification: 'unverified', cross_signing_ready: true}, {verification: 'unknown', cross_signing_ready: false}, {verification: 'verified', cross_signing_ready: false})})},
)

fuzz('nobody can bring a device to hand over its keys', 400, fc.asyncProperty(fc.array(step, {maxLength: 60, size: 'max'}), async steps => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  const {later, answer, answerAll} = createAnswers()
  const settle = async () => { for (let i = 0; i < 12; i++) await Promise.resolve() }
  let status = {verification: 'unknown', cross_signing_ready: false}
  let asked = 0
  /** What each request compares, which stays the same, and what the person says matches. */
  const real = new Map<string, number>()
  let said: number | null = null
  /** From "Use another device" until it's left. */
  let open = false
  const fromElsewhere = new Set<string>()
  /** Collected, because the code under test would catch what is thrown in a call. */
  const broken: string[] = []
  const must = (rule: string, holds: boolean) => void (holds || broken.push(rule))
  const {engine, emit} = fakeEngine({encryption: {
    status: async () => status,
    requestVerification: ({device_id}: {device_id?: string}) => {
      must('only a device without the keys asks everyone', device_id !== undefined || (status.verification === 'unverified' && !status.cross_signing_ready))
      must('only a device with the keys picks one', device_id === undefined || (status.verification === 'verified' && status.cross_signing_ready))
      return later(() => `mine${asked++}`).catch(() => { throw new Error('cancelled on creation by another ongoing request') })
    },
    acceptVerification: ({user_id, flow_id}: {user_id: string; flow_id: string}) => {
      must('a device with the keys accepts nothing', status.verification === 'unverified' && !status.cross_signing_ready)
      must('nothing is accepted unless the person waits for it', open)
      must('only a request from another device of the same account is accepted', user_id === ME && fromElsewhere.has(flow_id))
      return later(() => null)
    },
    startSasVerification: () => later(() => null),
    confirmVerification: ({flow_id}: {flow_id: string}) => {
      must('only the person confirms, and only what is on the screen', said !== null && said === real.get(flow_id))
      return later(() => null)
    },
    cancelVerification: () => later(() => null),
  }})
  const verification = createVerification({engine, userId: ME, changed: async () => {}, onDispose: () => {}} as unknown as ChatCore)
  await settle()
  for (const each of steps) {
    // Most of what happens is about the last request from here.
    const now = each.act === 'hear' && each.id === 'mine' ? {...each, id: `mine${Math.max(0, asked - 1)}`} : each
    const shown = verification.current()
    said = now.act === 'match' && shown?.step === 'compare' ? shown.numbers[0] : null
    if (now.act === 'join') open = true
    if (now.act === 'stop' || (now.act === 'start' && status.verification === 'verified' && status.cross_signing_ready)) open = false
    if (now.act === 'hear') {
      if (now.phase === 'requested' && now.user === ME && now.self && !now.byUs) fromElsewhere.add(now.id)
      const number = now.user === ME ? real.get(now.id) ?? now.number : now.number
      if (now.phase === 'compare' && now.user === ME) real.set(now.id, number)
      emit({type: 'verification', user_id: now.user, flow_id: now.id, state: {phase: now.phase, is_self: now.self, initiated_by_us: now.byUs, can_compare: now.self, emojis: [], decimals: [number, 0, 0], reason: ''}})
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

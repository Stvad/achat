import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import type {ChatCore} from './core'
import {fakeEngine} from './engine.testing'
import {createVerifyPerson} from './verifyPerson'
import {signingKeys} from '@/engine/status.testing'

const HOLDS = {verification: 'verified', signing_keys: signingKeys(true), recovery: 'enabled'}
const NEEDS = {verification: 'unverified', signing_keys: signingKeys(false), recovery: 'incomplete'}
const EMOJI = {phase: 'compare', emojis: [{symbol: '🐶', description: 'Dog'}], decimals: [1, 2, 3]}
const CROSSED = new Error('cancelled on creation by another ongoing request')
const [ANN, BEA, ME] = ['@ann:x', '@bea:x', '@me:x']
const settle = () => vi.advanceTimersByTimeAsync(0)

const device = async (status: object = HOLDS, {me = ME, state = 'joined'} = {}) => {
  const calls: string[] = []
  const call = (name: string) => vi.fn(async ({user_id, flow_id, mismatch}: {user_id: string; flow_id?: string; mismatch?: boolean}) => {
    calls.push([name, user_id.slice(1, 4), flow_id, mismatch && 'mismatch'].filter(Boolean).join(' '))
    return null
  })
  let asks = 0
  const encryption = {
    status: async () => status,
    requestVerification: vi.fn(async (params: {user_id: string}) => {
      await call('request')(params)
      return `mine${++asks}`
    }),
    acceptVerification: call('accept'), startSasVerification: call('emoji'), confirmVerification: call('confirm'), cancelVerification: call('cancel'),
  }
  const sendRawEvent = vi.fn(async ({content}: {content: {'m.relates_to': {event_id: string}}}) => { calls.push(`close ${content['m.relates_to'].event_id}`) })
  const {engine, emit} = fakeEngine({encryption, messages: {sendRawEvent}})
  const trust = {now: 'unverified'}
  const direct = vi.fn(async (id: string) => `!${id}`)
  const rooms = [ANN, BEA, ME].map(id => ({room_id: `!${id}`, state, is_direct: true, direct_targets: [id]}))
  const verify = createVerifyPerson({engine, userId: me, rooms: () => rooms, changed: async () => {}, onDispose: () => {}} as unknown as ChatCore, {
    identities: {look: async () => ({trust: trust.now, unconfirmed: []})}, chatWith: direct,
  } as unknown as Parameters<typeof createVerifyPerson>[1])
  await settle()
  const hear = async (id: string, now: object, user = BEA) => {
    emit({type: 'verification', user_id: user, flow_id: id, state: now})
    await settle()
  }
  const hearRequest = (id: string, user = BEA) => hear(id, {phase: 'requested', is_self: false, initiated_by_us: false}, user)
  return {verify, calls, encryption, direct, rooms, trust, hear, hearRequest, emit}
}
beforeEach(() => {
  vi.useFakeTimers()
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

it('compares with the one who was picked, and says verified only once the engine counts them so', async () => {
  const {verify, calls, trust, hear} = await device()
  await verify.start(BEA)
  await hear('mine1', {phase: 'choose', can_compare: true})
  await hear('mine1', EMOJI)
  expect(verify.current()).toEqual({personId: BEA, now: {step: 'compare', emoji: [{symbol: '🐶', name: 'Dog'}], numbers: [1, 2, 3]}})
  expect(calls).toEqual(['request bea', 'emoji bea mine1'])
  await verify.match()
  expect(calls.at(-1)).toBe('confirm bea mine1')
  await hear('mine1', {phase: 'done'})
  await vi.advanceTimersByTimeAsync(5000)
  expect(verify.current()!.now.step).toBe('matched')
  trust.now = 'verified'
  await vi.advanceTimersByTimeAsync(1000)
  expect(verify.current()!.now.step).toBe('done')
})

it('takes up what the other side said before the engine had answered with the request’s id', async () => {
  const {verify, calls, encryption, hear} = await device()
  let answer!: () => void
  encryption.requestVerification.mockImplementationOnce(() => new Promise(resolve => { answer = () => resolve('mine1') }))
  const started = verify.start(BEA)
  await settle()
  await hear('other', {phase: 'cancelled', reason: ''})
  await hear('mine1', {phase: 'choose', can_compare: true})
  expect(calls).toEqual([])
  answer()
  await started
  expect(calls).toEqual(['emoji bea mine1'])
})

it('begins a comparison once, though the engine can say twice that it may', async () => {
  const {verify, calls, hear} = await device()
  await verify.start(BEA)
  await hear('mine1', {phase: 'choose', can_compare: true})
  await hear('mine1', {phase: 'choose', can_compare: true})
  expect(calls).toEqual(['request bea', 'emoji bea mine1'])
})

it('says that it failed when the engine never counts them as verified', async () => {
  const {verify, hear} = await device()
  await verify.start(BEA)
  await hear('mine1', EMOJI)
  await verify.match()
  await hear('mine1', {phase: 'done'})
  await vi.advanceTimersByTimeAsync(60_000)
  expect(verify.current()!.now).toEqual({step: 'ended', why: 'failed'})
})

it('verifies nobody who ends it before the person here confirmed', async () => {
  const {verify, calls, trust, hear} = await device()
  trust.now = 'verified'
  await verify.start(BEA)
  await hear('mine1', EMOJI)
  await hear('mine1', {phase: 'done'})
  expect(verify.current()!.now).toEqual({step: 'ended', why: 'failed'})
  expect(calls).not.toContain('confirm bea mine1')
})

it('asks before it takes up a request, and only from someone with a chat here', async () => {
  const {verify, calls, hearRequest, hear} = await device()
  await hearRequest('stranger', '@else:x')
  await hearRequest('own device', ME)
  expect(verify.asked()).toBeNull()
  await hearRequest('theirs')
  expect(verify.asked()).toEqual({id: 'theirs', personId: BEA})
  expect(calls).toEqual([])
  await verify.start(BEA)
  await hear('theirs', {phase: 'choose', can_compare: true})
  expect(calls, 'who asked begins').toEqual(['accept bea theirs'])
  expect(verify.asked()).toBeNull()
})

it('mixes up nobody: what one person sends changes nothing about another', async () => {
  const {verify, calls, hear, hearRequest} = await device()
  await verify.start(BEA)
  await hear('mine1', EMOJI, ANN)
  await hearRequest('hers', ANN)
  expect(verify.current()).toEqual({personId: BEA, now: {step: 'waiting', asked: true}})
  await hear('mine1', EMOJI)
  await hear('mine1', {phase: 'cancelled', reason: ''}, ANN)
  expect(verify.current()!.now.step).toBe('compare')
  expect(calls).toEqual(['request bea'])
})

const CALLED_OFF = {step: 'ended', why: 'declined'}
const off = {phase: 'cancelled', reason: ''}
it.each([
  ['theirs is heard of first', async ({hearRequest, hear}: Awaited<ReturnType<typeof device>>) => { await hearRequest('theirs'); await hear('theirs', off); await hear('mine1', off) }],
  ['theirs is never heard of', async ({hear}: Awaited<ReturnType<typeof device>>) => { await hear('mine1', off) }],
  ['ours is called off first', async ({hear, hearRequest}: Awaited<ReturnType<typeof device>>) => { await hear('mine1', off); await hearRequest('theirs'); await hear('theirs', off) }],
])('can start over when both asked at the same moment, and %s', async (_, happens) => {
  const world = await device()
  await world.verify.start(BEA)
  await happens(world)
  expect(world.verify.current()!.now).toEqual(CALLED_OFF)
  expect(world.verify.asked(), 'the engine calls it off').toBeNull()
  expect(world.calls, 'closed once, or their other devices call off the next one').toEqual(['request bea', 'close mine1'])
  await world.hearRequest('next')
  await world.verify.start(BEA)
  expect(world.calls.at(-1), 'nothing is taken up before that').toBe('accept bea next')
})

it('says the same when the engine refuses to ask', async () => {
  const {verify, encryption} = await device()
  encryption.requestVerification.mockRejectedValueOnce(CROSSED)
  await verify.start(BEA)
  expect(verify.current()!.now).toEqual(CALLED_OFF)
})

it('takes up their request when it comes before its own went out', async () => {
  const {verify, calls, rooms, hearRequest} = await device()
  const [chat] = rooms.splice(1)
  const started = verify.start(BEA)
  await vi.advanceTimersByTimeAsync(400)
  await hearRequest('theirs')
  rooms.push(chat)
  await vi.advanceTimersByTimeAsync(1000)
  await started
  expect(calls).toEqual(['accept bea theirs'])
})

it('asks nobody without the account’s keys, and stops when they go', async () => {
  const without = await device(NEEDS)
  expect(without.verify.canVerify()).toBe(false)
  await expect(without.verify.start(BEA)).rejects.toThrow('doesn’t have your account’s keys')
  expect(without.calls).toEqual([])
  const {verify, calls, emit} = await device()
  await verify.start(BEA)
  emit({type: 'encryption_status', status: NEEDS})
  await settle()
  expect(verify.current()).toBeNull()
  expect(calls).toEqual(['request bea', 'cancel bea mine1'])
})

it('asks nobody whose invitation is still open', async () => {
  const {verify, calls} = await device(HOLDS, {state: 'invited'})
  await expect(verify.start(BEA)).rejects.toThrow('Accept that first')
  expect(calls).toEqual([])
  expect(verify.current()).toBeNull()
})

it('waits until the engine knows the chat, because it would make another', async () => {
  const {verify, calls, rooms} = await device()
  const [chat] = rooms.splice(1)
  const started = verify.start(BEA)
  await vi.advanceTimersByTimeAsync(2000)
  expect(calls).toEqual([])
  rooms.push(chat)
  await vi.advanceTimersByTimeAsync(1000)
  await started
  expect(calls).toEqual(['request bea'])
})

it('tells the other side when the emoji differ, and declines only who is shown', async () => {
  const {verify, calls, hear, hearRequest} = await device()
  await verify.start(BEA)
  await hear('mine1', EMOJI)
  await verify.differ()
  expect(calls.at(-1)).toBe('cancel bea mine1 mismatch')
  expect(verify.current()!.now).toEqual({step: 'ended', why: 'different'})
  verify.stop()
  await hearRequest('hers', ANN)
  await hearRequest('theirs')
  verify.decline()
  await settle()
  expect(calls.at(-1)).toBe('cancel ann hers')
  expect(verify.asked()).toEqual({id: 'theirs', personId: BEA})
})

it('takes the end of a request that was left for its own, and not for that of the next', async () => {
  const {verify, encryption, hear} = await device()
  let send!: (id: string) => void
  encryption.requestVerification.mockReturnValueOnce(new Promise(resolve => { send = resolve }))
  void verify.start(BEA)
  await settle()
  verify.stop()
  void verify.start(BEA)
  await hear('left', {phase: 'requested', is_self: false, initiated_by_us: true})
  await hear('left', off)
  send('left')
  await settle()
  await hear('mine1', EMOJI)
  expect(verify.current()!.now.step).toBe('compare')
})

it('waits with the next request until the last one is called off, and makes no chat for one that was left meanwhile', async () => {
  const {verify, calls, encryption, direct, hear} = await device()
  await verify.start(BEA)
  let done!: () => void
  encryption.cancelVerification.mockReturnValueOnce(new Promise(resolve => { done = () => resolve(null) }))
  verify.stop()
  direct.mockClear()
  void verify.start(BEA)
  await settle()
  expect(calls).toEqual(['request bea'])
  verify.stop()
  done()
  await settle()
  expect(direct).not.toHaveBeenCalled()
  await verify.start(BEA)
  await hear('mine2', EMOJI)
  expect(verify.current()!.now.step).toBe('compare')
})

it('goes on only with someone who can compare emoji, and calls off what fails', async () => {
  const {verify, calls, hear} = await device()
  await verify.start(BEA)
  await hear('mine1', {phase: 'choose', can_compare: false})
  await settle()
  expect(verify.current()!.now).toEqual({step: 'ended', why: 'failed'})
  expect(calls).toEqual(['request bea', 'cancel bea mine1'])
})

it('closes only requests from here, and only those the other side ended', async () => {
  const theirs = await device()
  await theirs.hearRequest('theirs')
  await theirs.verify.start(BEA)
  await theirs.hear('theirs', off)
  expect(theirs.calls).toEqual(['accept bea theirs'])
  const mine = await device()
  await mine.verify.start(BEA)
  await mine.hear('mine1', EMOJI)
  await mine.hear('mine1', off)
  expect(mine.calls, 'their other devices know once it began').toEqual(['request bea'])
})

it('asks about each request once, whatever news of it comes late', async () => {
  const {verify, calls, hear, hearRequest} = await device()
  await hearRequest('theirs')
  verify.decline()
  await hearRequest('theirs')
  expect(verify.asked()).toBeNull()
  await hearRequest('over')
  await hear('over', {phase: 'cancelled', reason: ''})
  await hearRequest('over')
  expect(verify.asked()).toBeNull()
  await verify.start(BEA)
  expect(calls.filter(call => call.startsWith('accept'))).toEqual([])
})

it('waits until everything before is called off, not only the last', async () => {
  const {verify, calls, encryption, hearRequest} = await device()
  let end!: () => void
  encryption.cancelVerification.mockImplementationOnce(() => new Promise(resolve => { end = () => resolve(null) }))
  await verify.start(BEA)
  verify.stop()
  await hearRequest('hers', ANN)
  verify.decline()
  await settle()
  expect(calls).toEqual(['request bea', 'cancel ann hers'])
  void verify.start(BEA)
  await settle()
  expect(calls).toHaveLength(2)
  end()
  await settle()
  expect(calls.at(-1)).toBe('request bea')
  expect(calls).toHaveLength(3)
})

it('doesn’t take late news of a request that it called off for its next one', async () => {
  const {verify, calls, encryption, hear} = await device()
  await verify.start(BEA)
  verify.stop()
  await settle()
  let send!: (id: string) => void
  encryption.requestVerification.mockReturnValueOnce(new Promise(resolve => { send = resolve }))
  void verify.start(BEA)
  await settle()
  await hear('mine1', {phase: 'requested', is_self: false, initiated_by_us: true})
  send('next')
  await settle()
  await hear('next', EMOJI)
  expect(verify.current()!.now.step).toBe('compare')
  verify.stop()
  await settle()
  expect(calls.at(-1)).toBe('cancel bea next')
})

it('says after a while that it takes long, gives up in the end, and is right about it if they turn out to be verified', async () => {
  const {verify, calls, trust, hear} = await device()
  await verify.start(BEA)
  await hear('mine1', EMOJI)
  await verify.match()
  await vi.advanceTimersByTimeAsync(16_000)
  expect(verify.current()!.now).toEqual({step: 'matched', isSlow: true})
  await vi.advanceTimersByTimeAsync(90_000)
  expect(verify.current()!.now).toEqual({step: 'ended', why: 'failed'})
  expect(calls.at(-1)).toBe('cancel bea mine1')
  await hear('mine1', {phase: 'done'})
  await vi.advanceTimersByTimeAsync(1000)
  expect(verify.current()!.now, 'the engine’s word alone isn’t enough').toEqual({step: 'ended', why: 'failed'})
  trust.now = 'verified'
  await vi.advanceTimersByTimeAsync(1000)
  expect(verify.current()!.now).toEqual({step: 'done'})
})

it('doesn’t give up while it looks whether they’re verified', async () => {
  const {verify, calls, trust, hear} = await device()
  await verify.start(BEA)
  await hear('mine1', EMOJI)
  await verify.match()
  await vi.advanceTimersByTimeAsync(90_000)
  await hear('mine1', {phase: 'done'})
  await vi.advanceTimersByTimeAsync(15_000)
  expect(verify.current()!.now.step).toBe('matched')
  expect(calls.at(-1)).toBe('confirm bea mine1')
  trust.now = 'verified'
  await vi.advanceTimersByTimeAsync(1000)
  expect(verify.current()!.now).toEqual({step: 'done'})
})

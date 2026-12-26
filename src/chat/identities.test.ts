import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import type {ChatCore} from './core'
import {fakeEngine} from './engine.testing'
import {createIdentities, LOOK_AGAIN_MS} from './identities'

const security = (over: object = {}) => ({verification: 'unverified', verification_violation: false, devices: [{device_id: 'D', display_name: 'Phone', cross_signed: true}], ...over})
const VERIFIED = security({verification: 'verified'})
const CHANGED = security({verification_violation: true})
const ROOM = '!r'

const start = (answers: Record<string, unknown>, {encrypted = true as boolean | null, others = Object.keys(answers)} = {}) => {
  const userSecurity = vi.fn(async ({user_id}: {user_id: string}) => {
    const answer = answers[user_id]
    if (answer instanceof Error) throw answer
    return answer ?? security({verification: 'unknown'})
  })
  const withdrawVerification = vi.fn(async ({user_id}: {user_id: string}) => { answers[user_id] = security() })
  const endings: (() => void)[] = []
  const {engine, emit} = fakeEngine({
    encryption: {userSecurity, withdrawVerification},
    members: {list: async () => ['@me:x', ...others].map(user_id => ({user_id, display_name: user_id.slice(1, 4)})), subscribe: async () => ({subscription: 1})},
    timeline: {unsubscribe: async () => null},
  })
  const identities = createIdentities({engine, userId: '@me:x', rooms: () => [{room_id: ROOM, encrypted}], changed: async () => {}, onGap: () => {}, onDispose: (end: () => void) => endings.push(end)} as unknown as ChatCore)
  return {identities, answers, userSecurity, withdrawVerification, emit, end: () => endings.forEach(end => end())}
}
const settle = () => vi.advanceTimersByTimeAsync(0)
beforeEach(() => {
  vi.useFakeTimers()
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

it.each([
  ['verified', VERIFIED], ['unverified', security()], ['none', security({verification: 'unknown'})], ['changed', CHANGED],
  // Should the engine ever say both, the warning counts.
  ['changed', security({verification: 'verified', verification_violation: true})],
])('says %s only when the engine does', async (trust, answer) => {
  const {identities} = start({'@bea:x': answer})
  expect(identities.of('@bea:x')).toBeNull()
  expect((await identities.look('@bea:x')).trust).toBe(trust)
  expect(identities.of('@bea:x')!.trust).toBe(trust)
})

it('forgets that someone is verified when it can’t be checked, but not a warning', async () => {
  const {identities, answers} = start({'@bea:x': VERIFIED, '@cat:x': CHANGED})
  await Promise.all([identities.look('@bea:x'), identities.look('@cat:x')])
  answers['@bea:x'] = answers['@cat:x'] = new Error('broken')
  await Promise.allSettled([identities.look('@bea:x'), identities.look('@cat:x')])
  expect([identities.of('@bea:x'), identities.of('@cat:x')!.trust]).toEqual([null, 'changed'])
})

it('goes by the last look, however late an earlier one is answered', async () => {
  const {identities, userSecurity} = start({'@bea:x': CHANGED})
  let answer!: (security: object) => void
  userSecurity.mockReturnValueOnce(new Promise(resolve => { answer = resolve }))
  const early = identities.look('@bea:x')
  await identities.look('@bea:x')
  answer(VERIFIED)
  await early
  expect(identities.of('@bea:x')!.trust).toBe('changed')
})

it('warns in a room about who changed or uses an unconfirmed device, and about nobody else', async () => {
  const {identities} = start({
    '@bea:x': CHANGED, '@cat:x': VERIFIED, '@dan:x': security(),
    '@eve:x': security({verification: 'verified', devices: [{device_id: 'OLD', display_name: null, cross_signed: false}]}),
    '@fay:x': security({devices: [{device_id: 'OLD', display_name: 'TV', cross_signed: false}]}),
    '@me:x': CHANGED,
  }, {others: ['@bea:x', '@cat:x', '@dan:x', '@eve:x', '@fay:x']})
  await identities.look('@me:x')
  expect(identities.doubts(ROOM)).toEqual([])
  identities.watch(ROOM)
  await settle()
  expect(identities.doubts(ROOM).map(({person, trust, unconfirmed}) => [person.id, trust, unconfirmed])).toEqual([['@bea:x', 'changed', []], ['@eve:x', 'verified', ['OLD']]])
})

it.each([['changed', CHANGED, false], ['verified on an unconfirmed device', security({verification: 'verified', devices: [{device_id: 'OLD', cross_signed: false}]}), true], ['unverified', security(), true]])(
  'says whether something may be written to someone who is %s', async (_, answer, expected) => {
    const {identities} = start({'@bea:x': answer})
    identities.watch(ROOM)
    await settle()
    expect(identities.mayWrite(ROOM)).toBe(expected)
  })

it.each([[true, 1], [null, 1], [false, 0]])('warns only where something is encrypted, or may be: %s', async (encrypted, count) => {
  const {identities} = start({'@bea:x': CHANGED}, {encrypted})
  identities.watch(ROOM)
  await settle()
  expect(identities.doubts(ROOM)).toHaveLength(count)
})

it.each([
  ['a message', ({emit}: ReturnType<typeof start>) => emit({type: 'timeline_diff'})],
  ['coming back online', ({emit}: ReturnType<typeof start>) => emit({type: 'sync_status', state: 'live'})],
  ['a while', () => vi.advanceTimersByTimeAsync(LOOK_AGAIN_MS)],
])('notices after %s that someone changed', async (_, happens) => {
  const world = start({'@bea:x': VERIFIED, '@cat:x': security()})
  world.identities.watch(ROOM)
  await settle()
  world.answers['@bea:x'] = CHANGED
  world.userSecurity.mockClear()
  await happens(world)
  await settle()
  expect(world.identities.doubts(ROOM).map(({person}) => person.id)).toEqual(['@bea:x'])
  expect(world.userSecurity.mock.calls.map(([{user_id}]) => user_id), 'those never verified have nothing to lose').toEqual(['@bea:x'])
})

it('stops looking once nobody has the room open', async () => {
  const {identities, userSecurity, emit} = start({'@bea:x': VERIFIED})
  const [one, two] = [identities.watch(ROOM), identities.watch(ROOM)]
  await settle()
  one()
  one()
  userSecurity.mockClear()
  emit({type: 'timeline_diff'})
  await settle()
  expect(userSecurity).toHaveBeenCalledOnce()
  two()
  await vi.advanceTimersByTimeAsync(3 * LOOK_AGAIN_MS)
  expect(userSecurity).toHaveBeenCalledOnce()
})

it('asks about each person only in small rooms', async () => {
  const others = Array.from({length: 150}, (_, i) => `@p${i}:x`)
  const {identities, userSecurity, answers} = start({}, {others})
  answers['@p7:x'] = CHANGED
  await identities.look('@p7:x')
  userSecurity.mockClear()
  identities.watch(ROOM)
  await settle()
  expect(userSecurity).toHaveBeenCalledOnce()
  expect(identities.doubts(ROOM).map(({person}) => person.id)).toEqual(['@p7:x'])
})

it('takes someone for unverified once the person accepts the change', async () => {
  const {identities, withdrawVerification} = start({'@bea:x': CHANGED})
  identities.watch(ROOM)
  await settle()
  await identities.acceptChange('@bea:x')
  expect(withdrawVerification).toHaveBeenCalledExactlyOnceWith({user_id: '@bea:x'})
  expect([identities.of('@bea:x')!.trust, identities.doubts(ROOM)]).toEqual(['unverified', []])
})

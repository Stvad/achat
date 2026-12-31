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
  const list = vi.fn(async () => ['@me:x', ...others].map(user_id => ({user_id, display_name: user_id.slice(1, 4)})))
  const subscribe = vi.fn(async () => ({subscription: 1}))
  const {engine, emit} = fakeEngine({
    encryption: {userSecurity, withdrawVerification},
    members: {list, subscribe},
    timeline: {unsubscribe: async () => null},
  })
  const identities = createIdentities({engine, userId: '@me:x', rooms: () => [{room_id: ROOM, encrypted}], changed: async () => {}, onGap: () => {}, onDispose: (end: () => void) => endings.push(end)} as unknown as ChatCore)
  return {identities, answers, others, list, subscribe, userSecurity, withdrawVerification, emit, end: () => endings.forEach(end => end())}
}
const settle = () => vi.advanceTimersByTimeAsync(0)
beforeEach(() => {
  localStorage.clear()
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
  ['a message', ({emit}: ReturnType<typeof start>) => emit({type: 'timeline_diff', diffs: []})],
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
})

it('asks only about those who have something to lose when a message arrives', async () => {
  const {identities, userSecurity, emit} = start({'@bea:x': VERIFIED, '@cat:x': security(), '@dan:x': security({verification: 'unknown'})})
  identities.watch(ROOM)
  await settle()
  userSecurity.mockClear()
  emit({type: 'timeline_diff', diffs: []})
  await settle()
  expect(userSecurity.mock.calls).toEqual([[{user_id: '@bea:x'}]])
  userSecurity.mockClear()
  await vi.advanceTimersByTimeAsync(LOOK_AGAIN_MS)
  expect(userSecurity.mock.calls.map(([{user_id}]) => user_id), 'the server is asked about those without an identity').toEqual(['@bea:x', '@cat:x'])
})

const send_state = {status: 'failed', recoverable: true, error: '', blocked: {kind: 'identity_changed', user_ids: ['@bea:x']}}
it.each([
  ['the engine says so', {type: 'sending_held_back', room_id: ROOM, user_ids: ['@bea:x']}],
  ['a message says so, because the engine did before anyone listened', {type: 'timeline_diff', diffs: [{op: 'push_back', value: {id: '1', kind: 'message', send_state}}]}],
])('asks about whoever something is held back for, also where it doesn’t look at everybody: %s', async (_, event) => {
  const many = Array.from({length: 120}, (_, i) => `@p${i}:x`)
  const {identities, userSecurity, emit} = start({'@bea:x': CHANGED}, {others: ['@bea:x', ...many]})
  identities.watch(ROOM)
  await settle()
  expect(userSecurity).not.toHaveBeenCalled()
  emit(event)
  await settle()
  expect(identities.mayWrite(ROOM)).toBe(false)
  expect(new Set(userSecurity.mock.calls.map(([{user_id}]) => user_id))).toEqual(new Set(['@bea:x']))
})

it('looks once more when something arrives during a round', async () => {
  const {identities, answers, userSecurity, emit} = start({'@bea:x': VERIFIED})
  identities.watch(ROOM)
  await settle()
  let answer!: (security: object) => void
  userSecurity.mockReturnValueOnce(new Promise(resolve => { answer = resolve }))
  emit({type: 'timeline_diff', diffs: []})
  await settle()
  answers['@bea:x'] = CHANGED
  emit({type: 'timeline_diff', diffs: []})
  answer(VERIFIED)
  await settle()
  expect(identities.mayWrite(ROOM)).toBe(false)
})

it('keeps watching after a look fails', async () => {
  const {identities, answers} = start({'@bea:x': VERIFIED, '@cat:x': new Error('broken')})
  identities.watch(ROOM)
  await settle()
  answers['@bea:x'] = new Error('broken')
  await vi.advanceTimersByTimeAsync(LOOK_AGAIN_MS)
  expect(identities.of('@bea:x')).toBeNull()
  answers['@bea:x'] = answers['@cat:x'] = CHANGED
  await vi.advanceTimersByTimeAsync(LOOK_AGAIN_MS)
  expect(identities.doubts(ROOM).map(({person}) => person.id)).toEqual(['@bea:x', '@cat:x'])
})

it('asks again who is here after that failed', async () => {
  const {identities, list} = start({'@bea:x': CHANGED})
  list.mockRejectedValueOnce(new Error('offline')).mockRejectedValueOnce(new Error('offline'))
  identities.watch(ROOM)
  await settle()
  expect(identities.mayWrite(ROOM)).toBe(true)
  await vi.advanceTimersByTimeAsync(LOOK_AGAIN_MS)
  expect(identities.mayWrite(ROOM)).toBe(false)
})

it.each([['says so', (emit: (event: object) => void) => emit({type: 'members_changed', subscription: 1})], ['was offline', (emit: (event: object) => void) => emit({type: 'sync_status', state: 'live'})]])(
  'looks at whoever came in, once the engine %s', async (_, happens) => {
    const {identities, answers, others, emit} = start({'@bea:x': security()})
    identities.watch(ROOM)
    await settle()
    others.push('@new:x')
    answers['@new:x'] = CHANGED
    happens(emit)
    await settle()
    expect(identities.doubts(ROOM).map(({person}) => person.id)).toEqual(['@new:x'])
  })

it('notices someone who was verified elsewhere, and that they changed later', async () => {
  const {identities, answers} = start({'@bea:x': security()})
  identities.watch(ROOM)
  await settle()
  for (const [now, trust] of [[VERIFIED, 'verified'], [CHANGED, 'changed']] as const) {
    answers['@bea:x'] = now
    await vi.advanceTimersByTimeAsync(LOOK_AGAIN_MS)
    expect(identities.of('@bea:x')!.trust).toBe(trust)
  }
})

it('stops looking once nobody has the room open', async () => {
  const {identities, userSecurity, emit} = start({'@bea:x': VERIFIED})
  const [one, two] = [identities.watch(ROOM), identities.watch(ROOM)]
  await settle()
  one()
  one()
  userSecurity.mockClear()
  emit({type: 'timeline_diff', diffs: []})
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
  // Started again.
  const next = start({}, {others})
  next.answers['@p7:x'] = CHANGED
  next.identities.watch(ROOM)
  await settle()
  expect(next.userSecurity.mock.calls).toEqual([[{user_id: '@p7:x'}]])
  expect(next.identities.mayWrite(ROOM)).toBe(false)
  userSecurity.mockClear()
  identities.watch(ROOM)
  await settle()
  expect(userSecurity).toHaveBeenCalledOnce()
  expect(identities.doubts(ROOM).map(({person}) => person.id)).toEqual(['@p7:x'])
})

it('goes by its own memory of who was verified as well as by the engine’s, until the person accepts the change', async () => {
  const {identities, answers} = start({'@me:x': VERIFIED, '@bea:x': VERIFIED}, {others: ['@bea:x']})
  await identities.look('@bea:x')
  answers['@bea:x'] = security()
  expect((await identities.look('@bea:x')).trust).toBe('changed')
  await expect(identities.checkBeforeSending(ROOM)).rejects.toThrow('nothing was sent')
  await identities.acceptChange('@bea:x')
  expect(identities.of('@bea:x')?.trust).toBe('unverified')
  await identities.checkBeforeSending(ROOM)
})

it('goes by the engine alone while the account’s own identity can’t be asked about, so that a message can still wait for a connection', async () => {
  const {identities, answers} = start({'@me:x': VERIFIED, '@bea:x': VERIFIED}, {others: ['@bea:x']})
  await identities.look('@bea:x')
  answers['@bea:x'] = security()
  answers['@me:x'] = new Error('offline')
  await identities.checkBeforeSending(ROOM)
  expect(identities.of('@bea:x')?.trust).toBe('unverified')
})

it('doesn’t go back on what the person accepted because of a look from before that', async () => {
  const {identities, answers, userSecurity} = start({'@me:x': VERIFIED, '@bea:x': CHANGED}, {others: ['@bea:x']})
  await identities.look('@bea:x')
  const {promise, resolve} = Promise.withResolvers<typeof CHANGED>()
  userSecurity.mockReturnValueOnce(promise)
  const earlier = identities.look('@bea:x')
  await identities.acceptChange('@bea:x')
  resolve(CHANGED)
  await earlier
  expect(answers['@bea:x']).toEqual(security())
  expect((await identities.look('@bea:x')).trust).toBe('unverified')
})

it('doesn’t take somebody for changed only because the account’s own keys aren’t here, or have just come', async () => {
  const {identities, answers, userSecurity} = start({'@me:x': security(), '@bea:x': VERIFIED}, {others: ['@bea:x']})
  await identities.look('@bea:x')
  answers['@bea:x'] = security()
  expect((await identities.look('@bea:x')).trust, 'nobody is verified without them').toBe('unverified')
  answers['@me:x'] = answers['@bea:x'] = VERIFIED
  userSecurity.mockResolvedValueOnce(security()) // from right before
  expect((await identities.look('@bea:x')).trust).toBe('verified')
})

it('takes someone for unverified once the person accepts the change', async () => {
  const {identities, withdrawVerification} = start({'@bea:x': CHANGED})
  identities.watch(ROOM)
  await settle()
  await identities.acceptChange('@bea:x')
  expect(withdrawVerification).toHaveBeenCalledExactlyOnceWith({user_id: '@bea:x'})
  expect([identities.of('@bea:x')!.trust, identities.doubts(ROOM)]).toEqual(['unverified', []])
})

it('goes on watching someone who counts as verified again by the time the change is accepted', async () => {
  const {identities, answers, withdrawVerification} = start({'@bea:x': CHANGED})
  await identities.look('@bea:x')
  answers['@bea:x'] = VERIFIED
  await identities.acceptChange('@bea:x')
  expect(withdrawVerification).not.toHaveBeenCalled()
  expect(identities.of('@bea:x')!.trust).toBe('verified')
})

it('knows whether someone is the only other one here', async () => {
  const {identities, others, emit} = start({'@bea:x': VERIFIED})
  identities.watch(ROOM)
  expect(identities.isAloneWith(ROOM, '@bea:x'), 'not before everyone was looked at').toBe(false)
  await settle()
  expect([identities.isAloneWith(ROOM, '@bea:x'), identities.isAloneWith(ROOM, '@cat:x'), identities.isAloneWith('!other', '@bea:x')]).toEqual([true, false, false])
  others.push('@cat:x')
  emit({type: 'sync_status', state: 'live'})
  await settle()
  expect(identities.isAloneWith(ROOM, '@bea:x')).toBe(false)
})

it('counts who is only invited, too: they can read what’s written from now on', async () => {
  const {identities, list} = start({'@bea:x': VERIFIED})
  list.mockResolvedValue([['@me:x', 'join'], ['@bea:x', 'join'], ['@cat:x', 'invite']].map(([user_id, membership]) => ({user_id: user_id!, display_name: user_id!, membership})))
  identities.watch(ROOM)
  await settle()
  expect(identities.others(ROOM)?.map(({id}) => id)).toEqual(['@bea:x', '@cat:x'])
  expect(identities.isAloneWith(ROOM, '@bea:x')).toBe(false)
})

it('says who else is there as soon as that’s known, and goes on saying it while it looks again', async () => {
  const {identities, others, emit, userSecurity, list} = start({'@bea:x': VERIFIED})
  const ids = () => identities.others(ROOM)?.map(({id}) => id) ?? null
  userSecurity.mockReturnValue(new Promise(() => {})) // who they are can take much longer
  expect(ids()).toBeNull()
  identities.watch(ROOM)
  expect(ids()).toBeNull()
  await settle()
  expect(ids()).toEqual(['@bea:x'])
  list.mockRejectedValue(new Error('offline'))
  others.push('@cat:x')
  emit({type: 'sync_status', state: 'live'})
  await settle()
  expect(ids()).toEqual(['@bea:x'])
})

const seenVerified = async (options = {}) => {
  const world = start({'@bea:x': VERIFIED}, options)
  await world.identities.look('@bea:x')
  return world
}
it.each([['open', true], ['not open', false]])('lets nothing out to someone who changed a moment ago, in a room that’s %s', async (_, isOpen) => {
  const {identities, answers} = await seenVerified()
  if (isOpen) identities.watch(ROOM)
  await settle()
  await identities.checkBeforeSending(ROOM)
  answers['@bea:x'] = CHANGED
  await expect(identities.checkBeforeSending(ROOM)).rejects.toThrow('isn’t who you verified')
  await identities.acceptChange('@bea:x')
  await identities.checkBeforeSending(ROOM)
})

it('lets nothing out while it can’t be checked who is there', async () => {
  const {identities, answers, list} = await seenVerified()
  list.mockRejectedValueOnce(new Error('offline'))
  await expect(identities.checkBeforeSending(ROOM)).rejects.toThrow('can’t be checked')
  answers['@bea:x'] = new Error('broken')
  await expect(identities.checkBeforeSending(ROOM)).rejects.toThrow('can’t be checked')
})

it('holds nothing back in a room that isn’t encrypted, or for someone who never verified anyone', async () => {
  const plain = await seenVerified({encrypted: false})
  plain.answers['@bea:x'] = CHANGED
  await plain.identities.checkBeforeSending(ROOM)
  localStorage.clear()
  const {identities, list} = start({'@bea:x': security()})
  await identities.checkBeforeSending(ROOM)
  expect(list).not.toHaveBeenCalled()
})

it('doesn’t go by what it knew before the room was opened again', async () => {
  const {identities, userSecurity} = await seenVerified()
  let answer!: (security: object) => void
  userSecurity.mockReturnValueOnce(new Promise(resolve => { answer = resolve }))
  identities.watch(ROOM)
  await settle()
  expect(identities.isAloneWith(ROOM, '@bea:x')).toBe(false)
  answer(VERIFIED)
  await settle()
  expect(identities.isAloneWith(ROOM, '@bea:x')).toBe(true)
})

it('no longer holds anything back because of someone whose change was accepted', async () => {
  const {identities, answers} = await seenVerified()
  answers['@bea:x'] = CHANGED
  await identities.acceptChange('@bea:x')
  answers['@bea:x'] = new Error('broken')
  await identities.checkBeforeSending(ROOM)
})

it('doesn’t trust an old list of who is here after a change that couldn’t be read', async () => {
  const {identities, answers, others, list, emit} = start({'@bea:x': VERIFIED})
  await identities.look('@new:x').then(() => { answers['@new:x'] = VERIFIED })
  await identities.look('@new:x')
  identities.watch(ROOM)
  await settle()
  others.push('@new:x')
  answers['@new:x'] = CHANGED
  list.mockRejectedValueOnce(new Error('offline'))
  emit({type: 'members_changed', subscription: 1})
  await settle()
  await expect(identities.checkBeforeSending(ROOM)).rejects.toThrow(/isn’t who you verified/)
  await vi.advanceTimersByTimeAsync(LOOK_AGAIN_MS)
  expect(identities.mayWrite(ROOM)).toBe(false)
})

it('goes by the last change of who is here, however late an earlier answer comes', async () => {
  const {identities, answers, others, list, emit} = start({'@bea:x': VERIFIED})
  identities.watch(ROOM)
  await settle()
  let answer!: (people: {user_id: string; display_name: string}[]) => void
  list.mockReturnValueOnce(new Promise(resolve => { answer = resolve }))
  emit({type: 'members_changed', subscription: 1})
  await settle()
  others.push('@new:x')
  answers['@new:x'] = CHANGED
  emit({type: 'members_changed', subscription: 1})
  await settle()
  answer([{user_id: '@bea:x', display_name: 'bea'}])
  await settle()
  expect(identities.doubts(ROOM).map(({person}) => person.id)).toEqual(['@new:x'])
})

it('no longer says that someone is the only other one here once that can’t be read', async () => {
  const {identities, list, emit} = start({'@bea:x': VERIFIED})
  identities.watch(ROOM)
  await settle()
  expect(identities.isAloneWith(ROOM, '@bea:x')).toBe(true)
  list.mockRejectedValue(new Error('offline'))
  emit({type: 'members_changed', subscription: 1})
  await settle()
  expect(identities.isAloneWith(ROOM, '@bea:x')).toBe(false)
})

it('trusts no list of who is here while it wouldn’t hear of a change, and tries again', async () => {
  const {identities, answers, others, subscribe} = start({'@bea:x': VERIFIED, '@new:x': VERIFIED}, {others: ['@bea:x']})
  await identities.look('@new:x')
  subscribe.mockRejectedValueOnce(new Error('offline'))
  identities.watch(ROOM)
  await settle()
  expect(identities.isAloneWith(ROOM, '@bea:x')).toBe(false)
  others.push('@new:x')
  answers['@new:x'] = CHANGED
  await expect(identities.checkBeforeSending(ROOM)).rejects.toThrow(/isn’t who you verified/)
  others.pop()
  await vi.advanceTimersByTimeAsync(LOOK_AGAIN_MS)
  expect(subscribe).toHaveBeenCalledTimes(2)
  expect(identities.isAloneWith(ROOM, '@bea:x')).toBe(true)
})

it('follows a room once, however long that takes to begin', async () => {
  const {identities, subscribe} = start({'@bea:x': VERIFIED})
  subscribe.mockReturnValue(new Promise(() => {}))
  identities.watch(ROOM)
  await vi.advanceTimersByTimeAsync(3 * LOOK_AGAIN_MS)
  expect(subscribe).toHaveBeenCalledOnce()
})

it('looks again at someone who had no identity when their room is opened', async () => {
  const {identities, answers, userSecurity, emit} = start({'@bea:x': security({verification: 'unknown'})})
  const close = identities.watch(ROOM)
  await settle()
  userSecurity.mockClear()
  emit({type: 'members_changed', subscription: 1})
  await vi.advanceTimersByTimeAsync(LOOK_AGAIN_MS)
  expect(userSecurity, 'the engine asks the server about each').not.toHaveBeenCalled()
  close()
  answers['@bea:x'] = CHANGED
  identities.watch(ROOM)
  await settle()
  expect(identities.mayWrite(ROOM)).toBe(false)
})

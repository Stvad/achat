import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import type {ChatCore} from './core'
import {fakeEngine} from './engine.testing'
import {createVerification} from './verification'
import {signingKeys} from '@/engine/status.testing'

const ME = '@me:x'
const HOLDS = {verification: 'verified', signing_keys: signingKeys(true)}
const NEEDS = {verification: 'unverified', signing_keys: signingKeys(false)}
/** It counts as verified, and its keys haven't come. */
const SIGNED = {verification: 'verified', signing_keys: signingKeys(false), backup_unlocked: false, account_data_key: false}
const EMOJI = {phase: 'compare', emojis: [{symbol: '🐶', description: 'Dog'}], decimals: [1, 2, 3]}
const settle = () => new Promise(resolve => setImmediate(resolve))

const device = async (status: object) => {
  const calls: string[] = []
  const call = (name: string, answer: unknown = null) => vi.fn(async ({flow_id, device_id, mismatch}: {flow_id?: string; device_id?: string; mismatch?: boolean}) => {
    calls.push([name, flow_id ?? device_id, mismatch && 'mismatch'].filter(Boolean).join(' '))
    return answer
  })
  let asks = 0
  const encryption = {
    status: vi.fn(async () => status), keyBackupStatus: vi.fn(async () => ({can_restore: false})),
    requestVerification: vi.fn(async (params: {device_id?: string}) => {
      await call('request')(params)
      return `mine${++asks}`
    }),
    acceptVerification: call('accept'), startSasVerification: call('emoji'), confirmVerification: call('confirm'), cancelVerification: call('cancel'),
  }
  const {engine, emit} = fakeEngine({encryption})
  const verification = createVerification({engine, userId: ME, changed: async () => {}, onDispose: () => {}} as unknown as ChatCore)
  await settle()
  const hear = async (id: string, state: object, user = ME) => {
    emit({type: 'verification', user_id: user, flow_id: id, state})
    await settle()
  }
  const hearRequest = (id: string, {self = true, user = ME} = {}) => hear(id, {phase: 'requested', is_self: self, initiated_by_us: false}, user)
  return {verification, calls, encryption, hear, hearRequest, emit}
}
beforeEach(() => void vi.spyOn(console, 'warn').mockImplementation(() => {}))
afterEach(() => void vi.useRealTimers())

it('compares with exactly the device that was picked, and confirms only when told', async () => {
  const {verification, calls, hear} = await device(HOLDS)
  await verification.start('PHONE')
  await hear('mine1', {phase: 'choose', can_compare: true})
  await hear('mine1', EMOJI)
  expect(verification.current()).toEqual({step: 'compare', emoji: [{symbol: '🐶', name: 'Dog'}], numbers: [1, 2, 3]})
  expect(calls).toEqual(['request PHONE', 'emoji mine1'])
  await verification.match()
  expect(calls.at(-1)).toBe('confirm mine1')
  expect(verification.current()).toEqual({step: 'matched', isSlow: false})
  await hear('mine1', {phase: 'done'})
  expect(verification.current()).toEqual({step: 'done'})
  verification.stop()
  expect(calls).toHaveLength(3)
})

it('takes up what the other side said before the engine had answered with the request’s id', async () => {
  const {verification, calls, encryption, hear} = await device(NEEDS)
  let answer!: () => void
  encryption.requestVerification.mockImplementationOnce(() => new Promise(resolve => { answer = () => resolve('mine1') }))
  const started = verification.join()
  await settle()
  await hear('other', {phase: 'cancelled', reason: ''})
  await hear('mine1', {phase: 'choose', can_compare: true})
  expect(calls).toEqual([])
  answer()
  await started
  expect(calls).toEqual(['emoji mine1'])
})

it('begins a comparison once, though the engine can say twice that it may', async () => {
  const {verification, calls, hear} = await device(HOLDS)
  await verification.start('PHONE')
  await hear('mine1', {phase: 'choose', can_compare: true})
  await hear('mine1', {phase: 'choose', can_compare: true})
  expect(calls).toEqual(['request PHONE', 'emoji mine1'])
})

it('never accepts a request on a device with the keys, and takes it back to ask for a comparison itself', async () => {
  const {verification, calls, hearRequest} = await device(HOLDS)
  await hearRequest('theirs')
  expect(verification.asked()).toEqual({id: 'theirs', canVerify: true})
  await expect(verification.join()).rejects.toThrow('already has')
  expect(calls).toEqual([])
  await verification.start('PHONE')
  expect(calls).toEqual(['cancel theirs', 'request PHONE'])
  expect(verification.asked()).toBeNull()
})

it('waits until the other’s request is called off, because the engine drops two that are open at once', async () => {
  const {verification, encryption, hearRequest} = await device(HOLDS)
  await hearRequest('theirs')
  let calledOff = () => {}
  encryption.cancelVerification.mockReturnValueOnce(new Promise(resolve => { calledOff = () => resolve(null) }))
  const started = verification.start('PHONE')
  await settle()
  expect(encryption.requestVerification).not.toHaveBeenCalled()
  calledOff()
  await started
  expect(encryption.requestVerification).toHaveBeenCalledOnce()
})

it('takes up a request by itself only while the person waits for one', async () => {
  const {verification, calls, hear, hearRequest} = await device(NEEDS)
  await hearRequest('early')
  expect(verification.asked()).toEqual({id: 'early', canVerify: false})
  expect(calls).toEqual([])
  await hear('early', {phase: 'cancelled', reason: ''})
  expect(verification.asked()).toBeNull()

  await verification.join()
  await hear('mine1', {phase: 'cancelled', reason: ''})
  expect(verification.current()).toEqual({step: 'waiting', asked: false})
  await hearRequest('theirs')
  expect(calls).toEqual(['request', 'accept theirs'])
  verification.stop()
  await hearRequest('late')
  expect(calls).toEqual(['request', 'accept theirs', 'cancel theirs'])
  expect(verification.asked()).toEqual({id: 'late', canVerify: false})
})

it('stops waiting for another device once it got the keys in another way', async () => {
  const {verification, calls, hearRequest, emit} = await device(NEEDS)
  await verification.join()
  emit({type: 'encryption_status', status: HOLDS})
  await settle()
  expect(verification.current()).toBeNull()
  await hearRequest('theirs')
  expect(calls).toEqual(['request', 'cancel mine1'])
})

it('asks no device without having the keys', async () => {
  const {verification, calls} = await device(NEEDS)
  await expect(verification.start('PHONE')).rejects.toThrow('doesn’t have your account’s keys')
  expect(calls).toEqual([])
})

it('takes up the request that is already there, and leaves it to the other side to begin', async () => {
  const {verification, calls, hear, hearRequest} = await device(NEEDS)
  await hearRequest('theirs')
  await verification.join()
  await hear('theirs', {phase: 'choose', can_compare: true})
  expect(calls).toEqual(['accept theirs'])
})

it.each([HOLDS, NEEDS])('does nothing about a request from another account', async status => {
  const {verification, calls, hearRequest} = await device(status)
  await hearRequest('stranger', {self: false, user: '@else:x'})
  await hearRequest('pretending', {self: true, user: '@else:x'})
  await hearRequest('odd', {self: false})
  expect(verification.asked()).toBeNull()
  if (status === NEEDS) {
    await verification.join()
    await hearRequest('stranger', {user: '@else:x'})
    expect(calls).toEqual(['request'])
  } else expect(calls).toEqual([])
})

it('says that the emoji differ, and that nothing was verified', async () => {
  const {verification, calls, hear} = await device(HOLDS)
  await verification.start('PHONE')
  await hear('mine1', EMOJI)
  await verification.differ()
  expect(calls.at(-1)).toBe('cancel mine1 mismatch')
  await hear('mine1', {phase: 'cancelled', reason: ''})
  await hear('mine1', {phase: 'done'})
  expect(verification.current()).toEqual({step: 'ended', why: 'different'})
  await verification.match()
  expect(calls).not.toContain('confirm mine1')
})

it.each([
  {after: [], why: 'declined'},
  {after: [EMOJI], why: 'stopped'},
  {after: [EMOJI, 'match'], why: 'failed'},
])('says how it ended: $why', async ({after, why}) => {
  const {verification, hear} = await device(HOLDS)
  await verification.start('PHONE')
  for (const step of after) await (typeof step === 'string' ? verification.match() : hear('mine1', step))
  await hear('mine1', {phase: 'cancelled', reason: 'The user cancelled the verification.'})
  expect(verification.current()).toEqual({step: 'ended', why})
})

it('calls off a request that was left before it was out', async () => {
  const {verification, calls} = await device(HOLDS)
  const started = verification.start('PHONE')
  await Promise.resolve() // it's on its way to the engine
  await Promise.resolve()
  verification.stop()
  await started
  expect(calls).toEqual(['request PHONE', 'cancel mine1'])
  expect(verification.current()).toBeNull()
})

it('goes on when the engine tells of a request before it has answered', async () => {
  const {verification, calls, encryption, hear} = await device(HOLDS)
  let answer: (id: string) => void = () => {}
  encryption.requestVerification.mockReturnValueOnce(new Promise(resolve => { answer = resolve }))
  const started = verification.start('PHONE')
  await settle()
  await hear('mine1', {phase: 'requested', is_self: true, initiated_by_us: true})
  await hear('mine1', {phase: 'choose', can_compare: true})
  answer('mine1')
  await started
  expect(calls).toEqual(['emoji mine1'])
})

it.each(['is being called off', 'has been answered'])('goes by its second request, although news of the first comes when that %s', async when => {
  const {verification, encryption, hear} = await device(NEEDS)
  const own = (id: string) => hear(id, {phase: 'requested', is_self: true, initiated_by_us: true})
  await verification.join()
  let calledOff = () => {}
  let answer = () => {}
  encryption.cancelVerification.mockReturnValueOnce(new Promise(resolve => { calledOff = () => resolve(null) }))
  const again = verification.join()
  await settle()
  if (when === 'is being called off') await own('mine1')
  const {requestVerification} = encryption
  const ask = requestVerification.getMockImplementation()!
  requestVerification.mockImplementationOnce(params => new Promise(resolve => { answer = () => resolve(ask(params)) }))
  calledOff()
  await settle()
  await own('mine1')
  await hear('mine1', EMOJI)
  expect(verification.current()).toEqual({step: 'waiting', asked: true})
  answer()
  await again
  await hear('mine2', EMOJI)
  expect(verification.current()).toMatchObject({step: 'compare'})
  await verification.match()
  expect(encryption.confirmVerification).toHaveBeenLastCalledWith({user_id: ME, flow_id: 'mine2'})
})

it('goes by its second request, although news of the first comes before the engine has answered that', async () => {
  const {verification, encryption, hear} = await device(NEEDS)
  let answer = () => {}
  encryption.requestVerification.mockImplementationOnce(() => new Promise(resolve => { answer = () => resolve('mine0') }))
  void verification.join()
  await settle()
  const again = verification.join()
  await hear('mine0', {phase: 'requested', is_self: true, initiated_by_us: true})
  answer()
  await again
  expect(encryption.cancelVerification).toHaveBeenCalledWith(expect.objectContaining({flow_id: 'mine0'}))
  await hear('mine1', EMOJI)
  expect(verification.current()).toMatchObject({step: 'compare'})
})

it('doesn’t take up a request again that was declined', async () => {
  const {verification, encryption, hearRequest} = await device(NEEDS)
  await hearRequest('theirs')
  verification.decline()
  await verification.join()
  await hearRequest('theirs')
  expect([verification.asked(), encryption.acceptVerification.mock.calls.length]).toEqual([null, 0])
})

it('says so when the others can’t be asked', async () => {
  const {verification, encryption} = await device(NEEDS)
  encryption.requestVerification.mockRejectedValueOnce(new Error('unavailable'))
  await expect(verification.join()).rejects.toThrow('can’t be asked right now')
  expect(verification.current()).toBeNull()
})

it('declines', async () => {
  const {verification, calls, hearRequest} = await device(HOLDS)
  await hearRequest('theirs')
  verification.decline()
  await settle()
  expect(calls).toEqual(['cancel theirs'])
  expect(verification.asked()).toBeNull()
})

it('says that the emoji differ when the other side saw it', async () => {
  const {verification, hear} = await device(HOLDS)
  await verification.start('PHONE')
  await hear('mine1', EMOJI)
  await verification.match()
  await hear('mine1', {phase: 'cancelled', reason: 'The SAS did not match.'})
  expect(verification.current()).toEqual({step: 'ended', why: 'different'})
})

it('asks again only after a request that was still on its way is called off', async () => {
  const {verification, calls, encryption} = await device(HOLDS)
  let answer: (id: string) => void = () => {}
  encryption.requestVerification.mockReturnValueOnce(new Promise(resolve => { answer = resolve }))
  void verification.start('PHONE')
  await settle()
  verification.stop()
  const again = verification.start('PHONE')
  await settle()
  expect(calls).toEqual([])
  answer('slow')
  await again
  expect(calls).toEqual(['cancel slow', 'request PHONE'])
})

it('asks again only after everything before is called off, not just the last of it', async () => {
  const {verification, calls, encryption, hearRequest} = await device(NEEDS)
  let answer: (id: string) => void = () => {}
  encryption.requestVerification.mockReturnValueOnce(new Promise(resolve => { answer = resolve }))
  void verification.join()
  await settle()
  await hearRequest('theirs')
  const again = verification.join()
  await settle()
  expect(calls).toEqual(['accept theirs', 'cancel theirs'])
  answer('slow')
  await again
  expect(calls).toEqual(['accept theirs', 'cancel theirs', 'cancel slow', 'request'])
})

it('lets nothing take the place of emoji that are on the screen', async () => {
  const {verification, calls, hear, hearRequest} = await device(NEEDS)
  await hearRequest('theirs')
  await verification.join()
  await hear('theirs', EMOJI)
  const shown = verification.current()
  await hear('theirs', {...EMOJI, decimals: [9, 9, 9]})
  await hearRequest('another')
  expect(verification.current()).toEqual(shown)
  expect(verification.asked()).toBeNull()
  expect(calls).toEqual(['accept theirs'])
})

it('accepts nothing on a device that has the keys but isn’t verified', async () => {
  const {verification, calls, hearRequest} = await device({verification: 'unverified', signing_keys: signingKeys(true)})
  await hearRequest('theirs')
  expect([verification.asked(), verification.canJoin()]).toEqual([null, false])
  await expect(verification.join()).rejects.toThrow('already has')
  expect(calls).toEqual([])
})

it('calls it off when it can’t go on', async () => {
  const {verification, calls, encryption, hear} = await device(HOLDS)
  await verification.start('PHONE')
  await hear('mine1', {phase: 'choose', can_compare: false})
  expect(calls).toEqual(['request PHONE', 'cancel mine1'])
  expect(verification.current()).toEqual({step: 'ended', why: 'failed'})

  await verification.start('PHONE')
  await hear('mine2', EMOJI)
  encryption.confirmVerification.mockRejectedValueOnce(new Error('offline'))
  await verification.match()
  expect(calls.at(-1)).toBe('cancel mine2')
  expect(verification.current()).toEqual({step: 'ended', why: 'failed'})
})

it('is done after all when the other device was only slow to sign', async () => {
  const {verification, hear, hearRequest, emit} = await device(NEEDS)
  await hearRequest('theirs')
  await verification.join()
  await hear('theirs', EMOJI)
  await verification.match()
  await hear('theirs', {phase: 'cancelled', reason: 'The other device did not sign this session'})
  expect(verification.current()).toEqual({step: 'ended', why: 'failed'})
  emit({type: 'encryption_status', status: HOLDS})
  expect(verification.current()).toEqual({step: 'done'})
})

it('goes on waiting when another device took the request first', async () => {
  const {verification, hear} = await device(NEEDS)
  await verification.join()
  await hear('mine1', {phase: 'accepted_elsewhere'})
  expect(verification.current()).toEqual({step: 'waiting', asked: false})
})

const CALLED_OFF = {phase: 'cancelled', reason: 'The user cancelled the verification.'}
const REFUSED = new Error('encryption.request_verification: request_verification: cancelled on creation by another ongoing request')

it.each(['mine first', 'theirs first'])('asks once more when both asked at the same moment, %s', async order => {
  const {verification, calls, hear} = await device(HOLDS)
  await verification.start('PHONE')
  for (const id of order === 'mine first' ? ['mine1', 'theirs'] : ['theirs', 'mine1']) await hear(id, CALLED_OFF)
  expect(calls.filter(call => call.startsWith('request'))).toEqual(['request PHONE', 'request PHONE'])
  expect(verification.current()).toEqual({step: 'waiting', asked: true})
  await hear('mine2', CALLED_OFF)
  await hear('theirs2', CALLED_OFF)
  expect(verification.current()).toEqual({step: 'ended', why: 'declined'})
  expect(calls.filter(call => call.startsWith('request'))).toHaveLength(2)
})

it('asks once more when the engine refuses because the other was sooner', async () => {
  const {verification, calls, encryption} = await device(HOLDS)
  encryption.requestVerification.mockRejectedValueOnce(REFUSED)
  await verification.start('PHONE')
  expect(calls).toEqual(['request PHONE'])
  expect(verification.current()).toEqual({step: 'waiting', asked: true})

  encryption.requestVerification.mockClear().mockRejectedValue(REFUSED)
  await expect(verification.start('PHONE')).rejects.toThrow('can’t be asked right now')
  expect(encryption.requestVerification).toHaveBeenCalledTimes(3)
})

// Then the other device may hear that the first one is called off before the request itself, take that up, and meet the second one with it.
const TIMED_OUT = {phase: 'cancelled', reason: 'The verification process timed out.'}
const crossLate = async (how: string) => {
  const it = await device(HOLDS)
  const first = Promise.withResolvers<string>()
  it.encryption.requestVerification.mockImplementationOnce(() => first.promise)
  void it.verification.start('PHONE')
  await settle()
  if (how !== 'the engine refuses') await it.hear('theirs', CALLED_OFF)
  first.reject(REFUSED)
  await settle()
  expect(it.encryption.requestVerification).toHaveBeenCalledTimes(2)
  return it
}
const LATE = ['the engine refuses', 'news of the other one comes']
it.each(LATE)('asks a third time if the first was still on its way when %s, and compares then', async how => {
  const {verification, encryption, hear} = await crossLate(how)
  await hear('mine1', CALLED_OFF)
  expect(verification.current()).toEqual({step: 'waiting', asked: true})
  await hear('mine2', {phase: 'choose', can_compare: true})
  await hear('mine2', EMOJI)
  expect(verification.current()).toMatchObject({step: 'compare'})
  expect(encryption.requestVerification).toHaveBeenCalledTimes(3)
  expect(encryption.cancelVerification).not.toHaveBeenCalled()
})

it.each(LATE)('never asks a fourth time, after %s', async how => {
  const {verification, encryption, hear} = await crossLate(how)
  for (const id of ['mine1', 'mine2', 'theirs2', 'mine1', 'mine2']) await hear(id, CALLED_OFF)
  expect(verification.current()).toEqual({step: 'ended', why: 'declined'})
  expect(encryption.requestVerification).toHaveBeenCalledTimes(3)
})

it.each(['The hash commitment did not match.', 'The expected user did not match the verified user'])('still warns that someone may be in between when the engine finds that before any emoji are up: %s', async reason => {
  const {verification, encryption, hear} = await crossLate('the engine refuses')
  await hear('mine1', {phase: 'choose', can_compare: true})
  await hear('mine1', {phase: 'cancelled', reason})
  expect(verification.current()).toEqual({step: 'ended', why: 'different'})
  expect(encryption.requestVerification).toHaveBeenCalledTimes(2)
})

it('doesn’t ask again by itself once emoji are up', async () => {
  const {verification, encryption, hear} = await crossLate('the engine refuses')
  await hear('mine1', EMOJI)
  await hear('mine1', CALLED_OFF)
  expect(verification.current()).toEqual({step: 'ended', why: 'stopped'})
  expect(encryption.requestVerification).toHaveBeenCalledTimes(2)
})

it('asks only twice if its own request wasn’t out yet when others were called off', async () => {
  const {verification, encryption, hear, hearRequest} = await device(HOLDS)
  const calledOff = Promise.withResolvers<null>()
  encryption.cancelVerification.mockImplementationOnce(() => calledOff.promise)
  await hearRequest('theirs')
  void verification.start('PHONE')
  await settle()
  await hear('unheard', CALLED_OFF)
  calledOff.resolve(null)
  await settle()
  await hear('mine1', CALLED_OFF)
  expect(verification.current()).toEqual({step: 'ended', why: 'declined'})
  expect(encryption.requestVerification).toHaveBeenCalledTimes(1)
})

it.each<[string, object | null, object]>([
  ['it timed out', null, TIMED_OUT],
  ['the other device had taken it up', {phase: 'choose', can_compare: true}, CALLED_OFF],
  ['an app that can compare only emoji had taken it up', {phase: 'waiting'}, CALLED_OFF],
])('doesn’t ask a third time when %s', async (_, answer, end) => {
  const {verification, encryption, hear} = await crossLate('the engine refuses')
  if (answer) await hear('mine1', answer)
  await hear('mine1', end)
  expect(verification.current()).toEqual({step: 'ended', why: 'declined'})
  expect(encryption.requestVerification).toHaveBeenCalledTimes(2)
})

it.each([['a No', CALLED_OFF], ['a timeout', TIMED_OUT]])('doesn’t ask again after %s, if no request crossed it', async (_, end) => {
  const {verification, encryption, hear} = await device(HOLDS)
  await verification.start('PHONE')
  await hear('mine1', end)
  expect(verification.current()).toEqual({step: 'ended', why: 'declined'})
  expect(encryption.requestVerification).toHaveBeenCalledTimes(1)
})

it('asks a third time when the engine refuses the second one, too', async () => {
  const {verification, encryption} = await device(HOLDS)
  encryption.requestVerification.mockRejectedValueOnce(REFUSED).mockRejectedValueOnce(REFUSED)
  await verification.start('PHONE')
  expect(verification.current()).toEqual({step: 'waiting', asked: true})
  expect(encryption.requestVerification).toHaveBeenCalledTimes(3)
})

it('says that the other device couldn’t be asked when the third one can’t be sent', async () => {
  const {verification, encryption, hear} = await device(HOLDS)
  encryption.requestVerification.mockRejectedValueOnce(REFUSED)
  await verification.start('PHONE')
  encryption.requestVerification.mockRejectedValueOnce(new Error('offline'))
  await hear('mine1', CALLED_OFF)
  expect(verification.current()).toEqual({step: 'ended', why: 'unasked'})
})

it('leaves asking again to the device with the keys, and takes that up', async () => {
  const {verification, calls, encryption, hear, hearRequest} = await device(NEEDS)
  encryption.requestVerification.mockRejectedValueOnce(REFUSED)
  await verification.join()
  expect(verification.current()).toEqual({step: 'waiting', asked: false})
  await hear('unheard', CALLED_OFF)
  expect(calls).toEqual([])
  await hearRequest('theirs')
  expect(calls).toEqual(['accept theirs'])
})

it('doesn’t ask again after a No, nor when a request it had heard of is called off', async () => {
  const {verification, calls, hear, hearRequest} = await device(HOLDS)
  await hearRequest('theirs')
  await verification.start('PHONE')
  await hear('theirs', CALLED_OFF)
  await hear('mine1', CALLED_OFF)
  expect(verification.current()).toEqual({step: 'ended', why: 'declined'})
  expect(calls).toEqual(['cancel theirs', 'request PHONE'])
})

it('doesn’t take the end of its own last request for a crossing', async () => {
  const {verification, calls, hear} = await device(HOLDS)
  await verification.start('PHONE')
  verification.stop()
  await verification.start('PHONE')
  await hear('mine1', CALLED_OFF)
  expect(calls).toEqual(['request PHONE', 'cancel mine1', 'request PHONE'])
})

it('doesn’t ask again once it lacks the keys', async () => {
  const {verification, calls, hear, emit} = await device(HOLDS)
  await verification.start('PHONE')
  emit({type: 'encryption_status', status: NEEDS})
  await hear('theirs', CALLED_OFF)
  expect(calls).toEqual(['request PHONE'])
})

it.each(['emoji on the screen', 'done'])('lets a request that it never heard of change nothing: %s', async when => {
  const {verification, calls, hear} = await device(HOLDS)
  await verification.start('PHONE')
  await hear('mine1', EMOJI)
  if (when === 'done') {
    await verification.match()
    await hear('mine1', {phase: 'done'})
  }
  const shown = verification.current()
  await hear('unheard', CALLED_OFF)
  expect(verification.current()).toEqual(shown)
  expect(calls).toEqual(when === 'done' ? ['request PHONE', 'confirm mine1'] : ['request PHONE'])
})

it('says that the other device couldn’t be asked when asking once more can’t be sent', async () => {
  const {verification, encryption, hear} = await device(HOLDS)
  await verification.start('PHONE')
  encryption.requestVerification.mockRejectedValue(new Error('offline'))
  await hear('theirs', CALLED_OFF)
  expect(verification.current()).toEqual({step: 'ended', why: 'unasked'})
})

it('doesn’t ask once more if the keys went while the engine refused', async () => {
  const {verification, calls, encryption, emit} = await device(HOLDS)
  let refuse: (error: Error) => void = () => {}
  encryption.requestVerification.mockReturnValueOnce(new Promise((_, reject) => { refuse = reject }))
  const started = verification.start('PHONE')
  await settle()
  emit({type: 'encryption_status', status: NEEDS})
  refuse(REFUSED)
  await expect(started).rejects.toThrow('can’t be asked right now')
  expect(calls).toEqual([])
})

it('doesn’t take a request that was left for the one that follows it', async () => {
  const {verification, encryption, hear} = await device(HOLDS)
  let send!: (id: string) => void
  encryption.requestVerification.mockReturnValueOnce(new Promise(resolve => { send = resolve }))
  void verification.start('PHONE')
  await settle()
  verification.stop()
  void verification.start('PHONE')
  await hear('left', {phase: 'requested', is_self: false, initiated_by_us: true})
  await hear('left', {phase: 'cancelled', reason: ''})
  send('left')
  await settle()
  await hear('mine1', EMOJI)
  expect(verification.current()?.step).toBe('compare')
})

/** Both said that the emoji match, as far as this one knows. */
const matched = async (status: object) => {
  vi.useFakeTimers({toFake: ['setTimeout', 'clearTimeout']})
  const all = await device(status)
  if (status === HOLDS) await all.verification.start('PHONE')
  else {
    await all.hearRequest('mine1')
    await all.verification.join()
  }
  await all.hear('mine1', EMOJI)
  await all.verification.match()
  return all
}

it.each([HOLDS, NEEDS])('says after a while that it takes long, and gives up in the end, also without a word from the engine: %j', async status => {
  const {verification, calls} = await matched(status)
  await vi.advanceTimersByTimeAsync(14_000)
  expect(verification.current()).toEqual({step: 'matched', isSlow: false})
  await vi.advanceTimersByTimeAsync(2000)
  expect(verification.current()).toEqual({step: 'matched', isSlow: true})
  await vi.advanceTimersByTimeAsync(80_000)
  expect(verification.current(), 'the engine gives up first, if it can').toEqual({step: 'matched', isSlow: true})
  await vi.advanceTimersByTimeAsync(10_000)
  expect(verification.current()).toEqual({step: 'ended', why: 'failed'})
  expect(calls.at(-1)).toBe('cancel mine1')
})

it('offers to ask again once nobody has answered for a while, and only then', async () => {
  vi.useFakeTimers({toFake: ['setTimeout', 'clearTimeout']})
  const {verification, calls, hear} = await device(NEEDS)
  await verification.join()
  await vi.advanceTimersByTimeAsync(14_000)
  expect(verification.current()).toEqual({step: 'waiting', asked: true})
  await vi.advanceTimersByTimeAsync(2000)
  expect(verification.current()).toEqual({step: 'waiting', asked: true, isSlow: true})
  await verification.join()
  expect(verification.current()).toEqual({step: 'waiting', asked: true})
  expect(calls).toEqual(['request', 'cancel mine1', 'request'])
  await hear('mine2', EMOJI)
  await vi.advanceTimersByTimeAsync(20_000)
  expect(verification.current()).toMatchObject({step: 'compare'})
})

it('counts anew for the next comparison', async () => {
  const {verification, hear} = await matched(HOLDS)
  await vi.advanceTimersByTimeAsync(10_000)
  await verification.start('PHONE')
  await hear('mine2', EMOJI)
  await verification.match()
  await vi.advanceTimersByTimeAsync(10_000)
  expect(verification.current()).toEqual({step: 'matched', isSlow: false})
})

it('is done after all when the engine says so later, but only if it had failed', async () => {
  const {verification, hear} = await matched(HOLDS)
  await vi.advanceTimersByTimeAsync(110_000)
  expect(verification.current()).toEqual({step: 'ended', why: 'failed'})
  await hear('mine1', {phase: 'confirmed'})
  expect(verification.current()).toEqual({step: 'ended', why: 'failed'})
  await hear('mine1', {phase: 'done'})
  expect(verification.current()).toEqual({step: 'done'})
})

it.each([HOLDS, NEEDS])('counts nothing as done that the person didn’t confirm here: %j', async status => {
  const {verification, hear, hearRequest} = await device(status)
  if (status === HOLDS) await verification.start('PHONE')
  else {
    await hearRequest('mine1')
    await verification.join()
  }
  await hear('mine1', {phase: 'done'})
  await hear('mine1', {phase: 'done'})
  expect(verification.current()).toEqual({step: 'ended', why: 'failed'})
})

it('waits no longer once the keys have come another way, and calls off what’s left', async () => {
  const {verification, calls, emit} = await matched(NEEDS)
  emit({type: 'encryption_status', status: HOLDS})
  await settle()
  expect(verification.current()).toEqual({step: 'done'})
  expect(calls.at(-1)).toBe('cancel mine1')
})

const PART = {...SIGNED, signing_keys: {...signingKeys(false), self_signing: true}}
it.each(['while it waits', 'after it gave up'])('is done once all keys have come, also if they come one by one: %s', async when => {
  const {verification, emit} = await matched(NEEDS)
  emit({type: 'encryption_status', status: SIGNED})
  if (when === 'after it gave up') await vi.advanceTimersByTimeAsync(110_000)
  emit({type: 'encryption_status', status: PART})
  expect(verification.current()?.step).toBe(when === 'after it gave up' ? 'ended' : 'matched')
  emit({type: 'encryption_status', status: HOLDS})
  expect(verification.current()).toEqual({step: 'done'})
})

it('never takes its own keys for the word of the other device, on the one that has them', async () => {
  const {verification, emit} = await matched(HOLDS)
  for (const status of [{...HOLDS, verification: 'unknown'}, HOLDS, NEEDS, HOLDS]) emit({type: 'encryption_status', status})
  expect(verification.current()?.step).not.toBe('done')
})

it('says soon that the keys haven’t come if this device counts as verified, and can ask again', async () => {
  const {verification, calls, emit} = await matched(NEEDS)
  emit({type: 'encryption_status', status: SIGNED})
  await vi.advanceTimersByTimeAsync(4000)
  expect(verification.current()).toEqual({step: 'matched', isSlow: false})
  await vi.advanceTimersByTimeAsync(2000)
  expect(verification.current()).toEqual({step: 'matched', isSlow: true, isKeyless: true})
  expect(verification.current()).toBe(verification.current()) // or React would draw for ever
  await vi.advanceTimersByTimeAsync(100_000)
  expect(verification.current()).toEqual({step: 'ended', why: 'keyless'})
  expect(verification.current()).toBe(verification.current())
  expect(verification.canJoin()).toBe(true)
  await verification.join()
  expect(calls.at(-1)).toBe('request')
  expect(verification.current()).toEqual({step: 'waiting', asked: true})
})

it('says only that it failed when nothing was compared, also on a device that counts as verified', async () => {
  const {verification, hear, hearRequest} = await device(SIGNED)
  await hearRequest('theirs')
  await verification.join()
  await hear('theirs', {phase: 'choose', can_compare: false})
  expect(verification.current()).toEqual({step: 'ended', why: 'failed'})
})

it('offers nothing while the keys are on their way after a comparison, and does again if they never come', async () => {
  const {verification, hear, hearRequest, emit} = await matched(NEEDS)
  await hear('mine1', {phase: 'done'})
  emit({type: 'encryption_status', status: SIGNED})
  verification.stop()
  await hearRequest('theirs')
  expect([verification.canJoin(), verification.asked()]).toEqual([false, null])
  await vi.advanceTimersByTimeAsync(61_000)
  expect([verification.canJoin(), verification.asked()]).toEqual([true, {id: 'theirs', canVerify: false}])
})

it('warns that the emoji differ, also if it had given up before it heard so', async () => {
  const {verification, hear} = await matched(HOLDS)
  await vi.advanceTimersByTimeAsync(110_000)
  await hear('mine1', {phase: 'cancelled', reason: 'The SAS did not match.'})
  expect(verification.current()).toEqual({step: 'ended', why: 'different'})
})

it('still warns that the emoji differ on a device that another one has verified', async () => {
  const {verification, hear, hearRequest} = await device(SIGNED)
  await hearRequest('theirs')
  await verification.join()
  await hear('theirs', EMOJI)
  await verification.differ()
  expect(verification.current()).toEqual({step: 'ended', why: 'different'})
})

it.each([
  ['one of the signing keys', {signing_keys: {...signingKeys(false), self_signing: true}}],
  ['the key of the backup', {backup_unlocked: true}],
  ['the key for reminders', {account_data_key: true}],
])('accepts nothing on a verified device that has %s to give away', async (_, has) => {
  const {verification, calls, hearRequest} = await device({...SIGNED, ...has})
  await hearRequest('theirs')
  expect([verification.asked(), verification.canJoin()]).toEqual([null, false])
  await expect(verification.join()).rejects.toThrow('already has')
  expect(calls).toEqual([])
})

it.each(['the engine says otherwise now', 'it can open the backup'])('looks once more before a verified device takes part, and doesn’t if %s', async why => {
  const {verification, calls, encryption, hearRequest} = await device(SIGNED)
  await hearRequest('theirs')
  if (why === 'it can open the backup') encryption.keyBackupStatus.mockResolvedValue({can_restore: true})
  else encryption.status.mockResolvedValue(HOLDS)
  await expect(verification.join()).rejects.toThrow('already has')
  expect(calls).toEqual([])
})

it('takes no part if it was left while it looked', async () => {
  const {verification, calls, encryption} = await device(SIGNED)
  const {promise, resolve} = Promise.withResolvers<object>()
  encryption.status.mockReturnValue(promise)
  const joining = verification.join()
  verification.stop()
  resolve(SIGNED)
  await joining
  expect([calls, verification.current()]).toEqual([[], null])
})

it('stays with a warning that the emoji differ, whatever the engine says later', async () => {
  const {verification, hear} = await matched(HOLDS)
  await hear('mine1', {phase: 'cancelled', reason: 'The SAS did not match.'})
  await hear('mine1', {phase: 'done'})
  expect(verification.current()).toEqual({step: 'ended', why: 'different'})
})

it('waits for nothing more once it’s over', async () => {
  const {verification, calls, hear} = await matched(HOLDS)
  await hear('mine1', {phase: 'done'})
  await vi.advanceTimersByTimeAsync(200_000)
  expect(verification.current()).toEqual({step: 'done'})
  expect(calls.at(-1)).toBe('confirm mine1')
})

it('leaves a comparison that nobody confirmed here once the keys have come', async () => {
  const {verification, hear, hearRequest, emit} = await device(NEEDS)
  await hearRequest('theirs')
  await verification.join()
  await hear('theirs', {phase: 'done'})
  expect(verification.current()).toEqual({step: 'ended', why: 'failed'})
  emit({type: 'encryption_status', status: PART})
  emit({type: 'encryption_status', status: HOLDS})
  expect(verification.current()).toBeNull()
})

it.each([[HOLDS], [PART, HOLDS]])('keeps the warning that the emoji differ when keys come', async (...statuses) => {
  const {verification, hear, emit} = await matched(NEEDS)
  await hear('mine1', {phase: 'cancelled', reason: 'The SAS did not match.'})
  for (const status of statuses) emit({type: 'encryption_status', status})
  expect(verification.current()).toEqual({step: 'ended', why: 'different'})
})

it('warns that the emoji differ, also if the keys have come before it heard so', async () => {
  const {verification, hear, emit} = await matched(NEEDS)
  emit({type: 'encryption_status', status: HOLDS})
  expect(verification.current()).toEqual({step: 'done'})
  await hear('mine1', {phase: 'cancelled', reason: 'The user cancelled the verification.'})
  expect(verification.current()).toEqual({step: 'done'})
  await hear('mine1', {phase: 'cancelled', reason: 'The SAS did not match.'})
  expect(verification.current()).toEqual({step: 'ended', why: 'different'})
})

it('knows whether this device counts as verified without its keys', async () => {
  const {verification, emit} = await device(NEEDS)
  const seen = [verification.isKeyless()]
  for (const status of [SIGNED, PART, HOLDS]) {
    emit({type: 'encryption_status', status})
    seen.push(verification.isKeyless())
  }
  expect(seen).toEqual([false, true, false, false])
})

/** The engine's answer with the request's id comes only when the returned function is called. */
const slowly = ({requestVerification}: Awaited<ReturnType<typeof device>>['encryption']) => {
  const {promise, resolve} = Promise.withResolvers<string>()
  requestVerification.mockImplementationOnce(() => promise)
  return () => resolve('mine1')
}

it.each([['codes, too', {phase: 'choose', can_compare: true}], ['only emoji', {phase: 'waiting'}]])('doesn’t offer to ask again once an app that can compare %s has answered, which would call that off', async (_, answer) => {
  vi.useFakeTimers({toFake: ['setTimeout', 'clearTimeout']})
  const early = await device(NEEDS)
  await early.verification.join()
  await early.hear('mine1', answer)
  await vi.advanceTimersByTimeAsync(20_000)
  expect(early.verification.current()).toEqual({step: 'waiting', asked: true})
  const late = await device(NEEDS)
  await late.verification.join()
  await vi.advanceTimersByTimeAsync(20_000)
  expect(late.verification.current()).toMatchObject({isSlow: true})
  await late.hear('mine1', answer)
  expect(late.verification.current()).toEqual({step: 'waiting', asked: true})
})

it('leaves the emoji on the screen when the engine says late, or twice, that the other side has answered', async () => {
  const {verification, hear} = await device(HOLDS)
  await verification.start('PHONE')
  await hear('mine1', EMOJI)
  await hear('mine1', {phase: 'waiting'})
  expect(verification.current()).toMatchObject({step: 'compare'})
})

it('goes on offering to ask again when the request was called off before it took long', async () => {
  vi.useFakeTimers({toFake: ['setTimeout', 'clearTimeout']})
  const {verification, hear} = await device(NEEDS)
  await verification.join()
  await hear('mine1', CALLED_OFF)
  await vi.advanceTimersByTimeAsync(20_000)
  expect(verification.current()).toEqual({step: 'waiting', asked: false})
})

it('begins nothing that somebody has left before the engine answered', async () => {
  const {verification, calls, encryption, hear} = await device(HOLDS)
  const answer = slowly(encryption)
  const started = verification.start('PHONE')
  await settle()
  await hear('mine1', {phase: 'choose', can_compare: true})
  void verification.stop()
  answer()
  await started
  await settle()
  expect(calls).toEqual(['cancel mine1'])
})

it('doesn’t say that the other device is asked when that was called off before the engine answered', async () => {
  vi.useFakeTimers({toFake: ['setTimeout', 'clearTimeout']})
  const {verification, encryption, hear} = await device(NEEDS)
  const answer = slowly(encryption)
  const joining = verification.join()
  await settle()
  await hear('mine1', {phase: 'requested', is_self: true, initiated_by_us: true})
  await hear('mine1', {phase: 'cancelled', reason: ''})
  const calledOff = verification.current()
  answer()
  await joining
  await vi.advanceTimersByTimeAsync(20_000)
  expect(verification.current()).toEqual(calledOff)
  expect(calledOff).toEqual({step: 'waiting', asked: false})
})

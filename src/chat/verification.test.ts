import {beforeEach, expect, it, vi} from 'vitest'
import type {ChatCore} from './core'
import {fakeEngine} from './engine.testing'
import {createVerification} from './verification'

const ME = '@me:x'
const HOLDS = {verification: 'verified', cross_signing_ready: true}
const NEEDS = {verification: 'unverified', cross_signing_ready: false}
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
    status: async () => status,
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

it('compares with exactly the device that was picked, and confirms only when told', async () => {
  const {verification, calls, hear} = await device(HOLDS)
  await verification.start('PHONE')
  await hear('mine1', {phase: 'choose', can_compare: true})
  await hear('mine1', EMOJI)
  expect(verification.current()).toEqual({step: 'compare', emoji: [{symbol: '🐶', name: 'Dog'}], numbers: [1, 2, 3]})
  expect(calls).toEqual(['request PHONE', 'emoji mine1'])
  await verification.match()
  expect(calls.at(-1)).toBe('confirm mine1')
  expect(verification.current()).toEqual({step: 'matched'})
  await hear('mine1', {phase: 'done'})
  expect(verification.current()).toEqual({step: 'done'})
  verification.stop()
  expect(calls).toHaveLength(3)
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
  const {verification, calls, hearRequest} = await device({verification: 'unverified', cross_signing_ready: true})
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

  encryption.requestVerification.mockRejectedValue(REFUSED)
  await expect(verification.start('PHONE')).rejects.toThrow('can’t be asked right now')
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
  if (when === 'done') await hear('mine1', {phase: 'done'})
  const shown = verification.current()
  await hear('unheard', CALLED_OFF)
  expect(verification.current()).toEqual(shown)
  expect(calls).toEqual(['request PHONE'])
})

it('says that it failed when asking once more does', async () => {
  const {verification, encryption, hear} = await device(HOLDS)
  await verification.start('PHONE')
  encryption.requestVerification.mockRejectedValue(new Error('offline'))
  await hear('theirs', CALLED_OFF)
  expect(verification.current()).toEqual({step: 'ended', why: 'failed'})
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

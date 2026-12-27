import {afterEach, expect, it, vi} from 'vitest'
import type {ChatCore} from './core'
import {createLocation} from './location'
import {heic, jpeg, unclearHeic} from './photos.testing'

const photo = (bytes: Uint8Array<ArrayBuffer>, type: string) => new File([bytes], 'photo', {type, lastModified: 5})
afterEach(() => {
  vi.restoreAllMocks()
  vi.useRealTimers()
})

const setUp = (saved: unknown = null) => {
  const server = {content: saved, offline: false}
  const state = {
    accountData: vi.fn(async () => server.content),
    setAccountData: vi.fn(async ({content}: {content: unknown}) => {
      if (server.offline) throw new Error('offline')
      server.content = content
      return null
    }),
  }
  return {server, state, location: createLocation({engine: {rpc: {room_state: state}}} as unknown as ChatCore)}
}

it('leaves the place out unless this chat was set to keep it', async () => {
  expect(await setUp().location.isKept('!a')).toBe(false)
  expect(await setUp({keep: 'yes'}).location.isKept('!a')).toBe(false)
  expect(await setUp({keep: true}).location.isKept('!a')).toBe(true)
  expect(await setUp().location.look(photo(heic, 'image/heic'))).toBe('known')
  expect(await setUp().location.look(photo(jpeg, 'image/jpeg'))).toBe('known')
  expect(await setUp().location.look(new File(['8BPS'], 'a.psd'))).toBe('unclear')
  expect(await setUp().location.look(photo(unclearHeic, 'image/heic'))).toBe('unclear')
  const {location, state} = setUp()
  state.accountData.mockRejectedValue(new Error('offline'))
  expect(await location.isKept('!a')).toBe(false)
})

it('goes by a choice at once, says when it couldn’t be saved, and saves it later', async () => {
  const {location, server} = setUp({keep: true})
  server.offline = true
  await expect(location.keep('!a', false)).rejects.toThrow('offline')
  expect([await location.isKept('!a'), await location.isKept('!b')]).toEqual([false, true])
  server.offline = false
  await location.isKept('!a')
  await vi.waitFor(() => expect(server.content).toMatchObject({keep: false}))
})

it('follows a later choice made on another device', async () => {
  const {location, server} = setUp()
  await location.keep('!a', true)
  expect(await location.isKept('!a')).toBe(true)
  server.content = {keep: false}
  expect(await location.isKept('!a')).toBe(false)
})

it('stops keeping places once another device said so, even if nothing was sent in between', async () => {
  vi.useFakeTimers()
  const {location, state} = setUp()
  state.setAccountData.mockResolvedValue(null) // saved, but not back with a sync yet
  await location.keep('!a', true)
  expect(await location.isKept('!a')).toBe(true)
  // Later it came back, and then the other device changed it. Here it was never asked for meanwhile.
  vi.advanceTimersByTime(60_000)
  expect(await location.isKept('!a')).toBe(false)
})

it('ends with the last of several quick choices', async () => {
  const {location, server, state} = setUp()
  let answerFirst = () => {}
  state.setAccountData.mockImplementationOnce(async ({content}) => {
    await new Promise<void>(resolve => (answerFirst = resolve))
    server.content = content
    return null
  })
  const first = location.keep('!a', true)
  await vi.waitFor(() => expect(state.setAccountData).toHaveBeenCalled())
  const others = [false, true, false].map(keep => location.keep('!a', keep))
  answerFirst()
  await Promise.all([first, ...others])
  expect(server.content).toMatchObject({keep: false})
  expect(state.setAccountData, 'those in between would only come back later').toHaveBeenCalledTimes(2)
})

it('leaves the place out after a quick yes and no, whichever of them has come back from the server', async () => {
  const {location, state} = setUp()
  state.setAccountData.mockResolvedValue(null) // saved, but not back with a sync yet
  await location.keep('!a', true)
  await location.keep('!a', false)
  expect(await location.isKept('!a')).toBe(false)
  state.accountData.mockResolvedValue({keep: true})
  expect(await location.isKept('!a')).toBe(false)
})

it('leaves the place out for as long as the server hasn’t sent back that it should', async () => {
  const {location, state} = setUp({keep: true})
  state.setAccountData.mockResolvedValue(null)
  await location.keep('!a', false)
  vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 600_000)
  expect(await location.isKept('!a')).toBe(false)
})

it('still leaves the place out after a moment in which the engine couldn’t say', async () => {
  const {location, state} = setUp({keep: true})
  state.setAccountData.mockResolvedValue(null)
  await location.keep('!a', false)
  vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 60_000)
  state.accountData.mockRejectedValueOnce(new Error('closed'))
  expect([await location.isKept('!a'), await location.isKept('!a')]).toEqual([false, false])
})

it('doesn’t undo what another device said since by saving a choice twice', async () => {
  const {location, server, state} = setUp()
  let answer = () => {}
  state.setAccountData.mockImplementationOnce(() => new Promise(resolve => (answer = () => resolve(null))))
  const chosen = location.keep('!a', true)
  await vi.waitFor(() => expect(state.setAccountData).toHaveBeenCalled())
  await location.isKept('!a') // asks while it isn't saved yet, so it's saved again if need be
  server.content = {keep: false}
  answer()
  await chosen
  await new Promise(resolve => setTimeout(resolve))
  expect(server.content).toEqual({keep: false})
})

/** The server, and the engine that hears of what it has only with `sync`. Without a number it's everything so far. */
const setUpBehind = (saved: unknown = null) => {
  const sent: unknown[] = [saved]
  let synced = 1
  const server = {
    sent,
    isAnswerLost: false,
    sync: (upTo = sent.length) => { synced = upTo },
  }
  const state = {
    accountData: async () => sent[synced - 1],
    setAccountData: async ({content}: {content: unknown}) => {
      sent.push(content)
      if (server.isAnswerLost) throw new Error('offline')
    },
  }
  return {server, location: createLocation({engine: {rpc: {room_state: state}}} as unknown as ChatCore)}
}

it('leaves the place out after a quick yes and no, however late the yes comes back', async () => {
  const {location, server} = setUpBehind()
  await location.keep('!a', true)
  await location.keep('!a', false)
  // As on a phone that was locked right after.
  vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 600_000)
  expect(await location.isKept('!a')).toBe(false)
  server.sync(2)
  expect(await location.isKept('!a')).toBe(false)
  server.sync()
  expect(await location.isKept('!a')).toBe(false)
})

it.each([
  {before: 'nothing', saved: null},
  {before: 'an earlier no', saved: {keep: false, id: 'earlier'}},
])('leaves the place out at once when another device says no after a yes here (before it was $before)', async ({saved}) => {
  const {location, server} = setUpBehind(saved)
  await location.keep('!a', true)
  expect(await location.isKept('!a')).toBe(true)
  server.sent.push({keep: false, id: 'elsewhere'})
  server.sync()
  expect(await location.isKept('!a')).toBe(false)
})

it('follows a later no from another device even when a yes here seemed not to be saved, and leaves that no alone', async () => {
  const {location, server} = setUpBehind()
  server.isAnswerLost = true
  await expect(location.keep('!a', true)).rejects.toThrow('offline')
  expect(await location.isKept('!a')).toBe(true)
  server.isAnswerLost = false
  server.sent.push({keep: false, id: 'elsewhere'})
  server.sync()
  expect(await location.isKept('!a')).toBe(false)
  await new Promise(resolve => setTimeout(resolve))
  expect(server.sent.at(-1)).toEqual({keep: false, id: 'elsewhere'})
})

it('doesn’t count a yes for longer because the clock went back', async () => {
  const {location} = setUpBehind()
  await location.keep('!a', true)
  vi.spyOn(Date, 'now').mockReturnValue(Date.now() - 3_600_000)
  expect(await location.isKept('!a')).toBe(false)
})

it('goes by a yes after a quick no although only the no has come back', async () => {
  const {location, server} = setUpBehind()
  await location.keep('!a', false)
  await location.keep('!a', true)
  server.sync(2)
  expect(await location.isKept('!a')).toBe(true)
})

it('goes by what was chosen while the engine was still looking', async () => {
  const {location, state} = setUp()
  await location.keep('!a', true)
  let answer = () => {}
  state.accountData.mockImplementationOnce(() => new Promise(resolve => (answer = () => resolve({keep: true}))))
  const kept = location.isKept('!a')
  await location.keep('!a', false)
  answer()
  expect(await kept).toBe(false)
})

it('leaves the place out while the engine can’t say what other devices chose', async () => {
  const {location, state} = setUp()
  state.accountData.mockRejectedValue(new Error('closed'))
  await location.keep('!a', true)
  expect(await location.isKept('!a')).toBe(false)
})

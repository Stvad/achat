import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import type {ChatCore} from './core'
import {createStaysDirect, forgetBecomingDirect} from './staysDirect'

beforeEach(() => {
  localStorage.clear()
  listeners.clear()
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

const listeners = new Set<(event: object) => void>()
const onEvent = (listener: (event: object) => void) => {
  listeners.add(listener)
  return () => {}
}
const connect = () => listeners.forEach(listener => listener({type: 'sync_status', state: 'live'}))
const BOT = '@bot:bridge.example.org'
/** The account on its server, and devices that hear from it a moment later. The engine adds a chat to the list of direct ones by itself
 *  (`src/engine/directChats.ts`), after the server has let them in. */
const world = (ids: readonly string[], isDirect: (id: string) => boolean = () => true) => {
  const server = {joined: new Set<string>(), direct: [] as string[]}
  const devices: (() => void)[] = []
  const tell = () => devices.forEach(each => each())
  const device = ({hearsAfter = 300, writesAfter = 0, isNew = false} = {}) => {
    let [heard, isClosed] = [new Set<string>(), false]
    const sync = () => {
      const joined = new Set(server.joined)
      setTimeout(() => { heard = joined }, hearsAfter)
    }
    devices.push(sync)
    const rooms = () => (isNew && !heard.size ? [] : ids).map(room_id => ({room_id, state: heard.has(room_id) ? 'joined' : 'invited'}))
    const join = async (id: string) => {
      server.joined.add(id)
      tell()
      await new Promise(resolve => { setTimeout(resolve, writesAfter) })
      if (isClosed) return new Promise<never>(() => {})
      if (isDirect(id)) server.direct = [...server.direct, id]
      return id
    }
    const setDirect = vi.fn(async ({room_id}: {room_id: string}) => {
      server.direct = [...server.direct, room_id]
      return null
    })
    const eventsRaw = async ({room_id}: {room_id: string}) => [{sender: BOT, content: {membership: 'invite', is_direct: isDirect(room_id)}}]
    const data = vi.fn(async () => ({[BOT]: server.direct}))
    const staying = createStaysDirect({engine: {onEvent, rpc: {account: {data, setDirect}, room_state: {eventsRaw}}}, userId: '@me:x', rooms, onDispose: () => {}, listed: Promise.resolve()} as unknown as ChatCore)
    sync()
    const mayJoin = vi.fn(async () => true)
    return {accept: (id: string, how = () => join(id)) => staying(id, how, mayJoin), mayJoin, setDirect, data, hear: sync, close: () => { isClosed = true }}
  }
  return {server, device}
}
const ROOMS = ['!a:x', '!b:x', '!c:x', '!d:x']

it('looks once whether they’re on the list, puts nothing there twice, and leaves nothing on the device', async () => {
  const {server, device} = world(ROOMS)
  const {accept, setDirect, data} = device()
  for (const id of ROOMS) void accept(id)
  await vi.runAllTimersAsync()
  expect([server.direct, setDirect.mock.calls.length, localStorage.length]).toEqual([ROOMS, 0, 0])
  expect(data.mock.calls.length).toBeLessThanOrEqual(2)
})

it('puts in again what another device wrote over at the same moment', async () => {
  const {server, device} = world(ROOMS)
  void device().accept('!a:x')
  await vi.advanceTimersByTimeAsync(100)
  server.direct = []
  await vi.runAllTimersAsync()
  expect(server.direct).toEqual(['!a:x'])
})

it('puts in again what another device writes over later, but only in the first minute: after that, somebody made it a group', async () => {
  const {server, device} = world(ROOMS)
  void device().accept('!a:x')
  await vi.advanceTimersByTimeAsync(5000)
  const writeOver = async () => {
    server.direct = []
    listeners.forEach(listener => listener({type: 'account_data_changed', event_type: 'm.direct'}))
    await vi.advanceTimersByTimeAsync(1000)
  }
  await writeOver()
  expect(server.direct).toEqual(['!a:x'])
  await vi.advanceTimersByTimeAsync(60_000)
  await writeOver()
  expect(server.direct).toEqual([])
})

it('doesn’t go on for ever if it doesn’t get there, because whoever invited them is gone', async () => {
  const {device} = world(ROOMS)
  const {accept, data, setDirect} = device()
  data.mockResolvedValue({[BOT]: []})
  setDirect.mockImplementation(async () => {
    setTimeout(() => listeners.forEach(listener => listener({type: 'account_data_changed', event_type: 'm.direct'})), 300)
    return null
  })
  void accept('!a:x')
  await vi.runAllTimersAsync()
  expect(setDirect.mock.calls.length).toBeLessThanOrEqual(3)
})

it('keeps trying with each connection for as long as the server doesn’t take it', async () => {
  localStorage.setItem('achat.becomes-direct @me:x', '["!a:x"]')
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  const {server, device} = world(ROOMS)
  server.joined.add('!a:x')
  const {setDirect} = device()
  for (let i = 0; i < 5; i++) setDirect.mockRejectedValueOnce(new Error('busy'))
  await vi.runAllTimersAsync()
  for (let i = 0; i < 5; i++) {
    expect(server.direct).toEqual([])
    connect()
    await vi.runAllTimersAsync()
  }
  expect([server.direct, localStorage.length]).toEqual([['!a:x'], 0])
})

it('puts one in at the next start if achat was closed right after the server let them in, and then thinks no more of it', async () => {
  const {server, device} = world(ROOMS)
  const first = device({writesAfter: 1000})
  void first.accept('!a:x')
  await vi.advanceTimersByTimeAsync(500)
  first.close()
  await vi.advanceTimersByTimeAsync(1000)
  expect(server.direct).toEqual([])
  device({hearsAfter: 10_000, isNew: true})
  await vi.runAllTimersAsync()
  expect([server.direct, localStorage.length]).toEqual([['!a:x'], 0])
})

it('leaves nothing on the device after signing out, nor what the version before noted', async () => {
  localStorage.setItem('achat.stays-direct @me:x', '["@ann:x !ann:x"]')
  const {accept} = world(ROOMS).device({writesAfter: 1000})
  void accept('!a:x')
  await vi.advanceTimersByTimeAsync(500)
  expect(localStorage.length).toBe(2)
  await forgetBecomingDirect()
  expect(localStorage.length).toBe(0)
})

it('leaves a group a group, and asks nothing for it', async () => {
  const {server, device} = world(ROOMS, id => id !== '!b:x')
  const {accept, data} = device()
  void accept('!b:x')
  await vi.runAllTimersAsync()
  expect([server.direct, data.mock.calls.length, localStorage.length]).toEqual([[], 0, 0])
})

it('doesn’t join, and notes nothing, if that isn’t wanted any more', async () => {
  const {server, device} = world(ROOMS)
  const {accept, mayJoin} = device()
  mayJoin.mockResolvedValueOnce(false)
  const joined = accept('!a:x')
  await vi.runAllTimersAsync()
  expect([await joined, server.joined.size, localStorage.length]).toEqual([null, 0, 0])
})

it('passes on what went wrong, looks all the same, and keeps no other one waiting', async () => {
  const {server, device} = world(ROOMS)
  const {accept, setDirect} = device({hearsAfter: 8000})
  await expect(accept('!a:x', async () => {
    server.joined.add('!a:x')
    throw new Error('no answer')
  })).rejects.toThrow('no answer')
  let isIn = false
  void accept('!b:x').then(() => { isIn = true })
  await vi.advanceTimersByTimeAsync(0)
  expect(isIn).toBe(true)
  await vi.runAllTimersAsync()
  expect([server.direct.toSorted(), setDirect.mock.calls]).toEqual([['!a:x', '!b:x'], [[{room_id: '!a:x', direct: true}]]])
})

it.each([['fails', () => Promise.reject(new Error('offline'))], ['never ends', () => new Promise<never>(() => {})]])('puts one in with the next connection if the first look %s', async (_, how) => {
  localStorage.setItem('achat.becomes-direct @me:x', '["!a:x"]')
  const {server, device} = world(ROOMS)
  server.joined.add('!a:x')
  device().data.mockImplementationOnce(how)
  vi.spyOn(console, 'warn').mockImplementationOnce(() => {})
  await vi.runAllTimersAsync()
  expect(server.direct).toEqual([])
  connect()
  await vi.runAllTimersAsync()
  expect([server.direct, localStorage.length]).toEqual([['!a:x'], 0])
})

import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import type {ChatCore} from './core'
import {createStaysDirect, forgetBecomingDirect} from './staysDirect'

beforeEach(() => {
  localStorage.clear()
  listeners.clear()
  vi.useFakeTimers()
})
afterEach(() => void vi.useRealTimers())

const listeners = new Set<(event: object) => void>()
const onEvent = (listener: (event: object) => void) => {
  listeners.add(listener)
  return () => {}
}
const connect = () => listeners.forEach(listener => listener({type: 'sync_status', state: 'live'}))
const BOT = '@bot:bridge.example.org'
const [ANN, OLD] = ['@ann:x', '!ann:x']
type Lists = Record<string, string[]>
/** The account on its server, and devices that hear from it a moment later. The engine writes its lists of direct chats as it does: from what it
 *  heard last (`set_is_direct` in matrix-rust-sdk). `direct` is what they have for the bot, and `lists` all of them. */
const world = (ids: readonly string[], isDirect: (id: string) => boolean = () => true) => {
  const server = {
    joined: new Set<string>(), lists: {} as Lists,
    get direct() { return this.lists[BOT] ?? [] },
    set direct(ids: string[]) { this.lists = {...this.lists, [BOT]: ids} },
  }
  const device = ({hearsAfter = 300, writesAfter = 0, isNew = false, isSlow = false} = {}) => {
    const heard = {joined: new Set<string>(), lists: {} as Lists}
    const sync = () => {
      const [joined, lists] = [new Set(server.joined), structuredClone(server.lists)]
      setTimeout(() => Object.assign(heard, {joined, lists}), hearsAfter)
    }
    devices.push(sync)
    let [isClosed, isLost] = [false, false]
    const wait = (ms: number) => new Promise(resolve => { setTimeout(resolve, ms) })
    const tell = () => devices.forEach(each => each())
    const targetsOf = (id: string) => Object.keys(heard.lists).filter(person => heard.lists[person].includes(id))
    const rooms = () => (isNew && !heard.joined.size ? [] : [...ids, ...[...heard.joined].filter(id => !ids.includes(id))]).map(room_id => (
      heard.joined.has(room_id) ? {room_id, room_kind: 'text', state: 'joined', is_direct: targetsOf(room_id).length > 0, direct_targets: targetsOf(room_id)}
        : {room_id, room_kind: 'text', state: 'invited', is_direct: isDirect(room_id) && !isSlow, direct_targets: []}))
    const join = async (id: string) => {
      server.joined.add(id)
      tell()
      const mine = structuredClone(heard.lists)
      await wait(writesAfter)
      if (isLost) return new Promise<never>(() => {})
      if (isDirect(id)) server.lists = {...mine, [BOT]: [...new Set([...mine[BOT] ?? [], id])]}
      tell()
      if (isClosed) return new Promise<never>(() => {})
      return id
    }
    const setDirect = vi.fn(async ({room_id}: {room_id: string}) => {
      server.direct = [...server.direct, room_id]
      tell()
      return null
    })
    const setData = vi.fn(async ({content}: {content: Lists}) => {
      server.lists = structuredClone(content)
      tell()
      return null
    })
    const eventsRaw = async ({room_id}: {room_id: string}) => [{sender: BOT, content: {membership: 'invite', is_direct: isDirect(room_id)}}]
    const data = vi.fn(async () => structuredClone(server.lists) as unknown)
    const staying = createStaysDirect({engine: {onEvent, rpc: {account: {data, setData, setDirect}, room_state: {eventsRaw}}}, userId: '@me:x', rooms, onDispose: () => {}, listed: Promise.resolve()} as unknown as ChatCore)
    sync()
    const mayJoin = vi.fn<(isSafe: boolean) => Promise<boolean>>(async () => true)
    return {accept: (id: string) => staying(id, () => join(id), mayJoin), mayJoin, setDirect, setData, data, hear: sync, /** Unless it's `sent`, what the engine was about to write gets lost, too. */
      close: ({sent = false} = {}) => { [isClosed, isLost] = [true, !sent] }}
  }
  const devices: (() => void)[] = []
  return {server, device}
}
const ROOMS = ['!a:x', '!b:x', '!c:x', '!d:x']

it('waits until the engine has heard of one before the next, so that it doesn’t take it out again', async () => {
  const {server, device} = world(ROOMS)
  const {accept, setDirect} = device()
  const all = (async () => { for (const id of ROOMS) await accept(id) })()
  await vi.runAllTimersAsync()
  await all
  expect(server.direct.toSorted()).toEqual(ROOMS)
  expect(setDirect).not.toHaveBeenCalled()
})

it('puts in again what another device took out meanwhile', async () => {
  const {server, device} = world(ROOMS)
  const [quick, slow] = [device(), device({writesAfter: 2000})]
  const all = Promise.all([(async () => { for (const id of ROOMS) await quick.accept(id) })(), slow.accept(ROOMS[0])])
  await vi.runAllTimersAsync()
  await all
  expect(server.direct.toSorted()).toEqual(ROOMS)
})

it('waits after putting one in, too, or the next would take it out again', async () => {
  const {server, device} = world(ROOMS)
  const {accept, setDirect} = device({writesAfter: 1000})
  server.joined.add('!b:x') // by another device, whose list was written over
  void accept('!a:x')
  await vi.runAllTimersAsync()
  void accept('!c:x')
  await vi.runAllTimersAsync()
  expect([server.direct.toSorted(), setDirect.mock.calls.length]).toEqual([['!a:x', '!b:x', '!c:x'], 1])
})

it('doesn’t join, and notes nothing, if that isn’t wanted any more once it’s its turn', async () => {
  const {server, device} = world(ROOMS)
  server.lists = {[ANN]: [OLD]}
  const {accept, mayJoin} = device()
  mayJoin.mockResolvedValueOnce(false)
  const joined = accept('!a:x')
  await vi.runAllTimersAsync()
  expect([await joined, server.joined.size, localStorage.length]).toEqual([null, 0, 0])
})

it('leaves a group a group, and asks nothing for it', async () => {
  const {server, device} = world(ROOMS, id => id !== '!b:x')
  const {accept, data} = device()
  void accept('!b:x')
  await vi.runAllTimersAsync()
  expect([server.direct, data.mock.calls.length]).toEqual([[], 0])
})

it('passes on what went wrong, and doesn’t keep the next one waiting for ever', async () => {
  const never = () => new Promise<never>(() => {})
  const staying = createStaysDirect({engine: {onEvent, rpc: {account: {data: never}, room_state: {eventsRaw: async () => [{sender: BOT, content: {membership: 'invite', is_direct: true}}]}}}, userId: '@me:x', onDispose: () => {}, listed: Promise.resolve(), rooms: () => [{room_id: '!a:x', state: 'invited', is_direct: true}]} as unknown as ChatCore)
  const refused = expect(staying('!a:x', async () => { throw new Error('no') }, async () => true)).rejects.toThrow('no')
  await vi.advanceTimersByTimeAsync(4000)
  await refused
  const next = staying('!a:x', async () => 'in', async () => true)
  await vi.advanceTimersByTimeAsync(24_000)
  expect(await next).toBe('in')
})

it('puts one in at the next start if achat was closed right after the server let them in, and then thinks no more of it', async () => {
  const {server, device} = world(ROOMS)
  const first = device({writesAfter: 1000, isSlow: true}) // the list doesn't say yet that it's direct
  void first.accept('!a:x')
  await vi.advanceTimersByTimeAsync(500)
  first.close()
  await vi.runAllTimersAsync()
  expect(server.direct).toEqual([])
  device({hearsAfter: 10_000, isNew: true})
  await vi.runAllTimersAsync()
  expect([server.direct, localStorage.length]).toEqual([['!a:x'], 0])
})

it('leaves nothing on the device once all is done, or after signing out', async () => {
  const {device} = world(ROOMS)
  const {accept, close} = device({writesAfter: 1000})
  void accept('!a:x')
  await vi.runAllTimersAsync()
  expect(localStorage.length).toBe(0)
  void accept('!b:x')
  await vi.advanceTimersByTimeAsync(500)
  close()
  expect(localStorage.length).toBe(1)
  await forgetBecomingDirect()
  expect(localStorage.length).toBe(0)
})

it('makes nobody wait for a chat that isn’t direct', async () => {
  const never = () => new Promise<never>(() => {})
  const staying = createStaysDirect({engine: {onEvent, rpc: {account: {data: never}, room_state: {eventsRaw: async ({room_id}: {room_id: string}) => [{sender: BOT, content: {membership: 'invite', is_direct: room_id === '!a:x'}}]}}}, userId: '@me:x', onDispose: () => {}, listed: Promise.resolve(), rooms: () => []} as unknown as ChatCore)
  void staying('!a:x', async () => 'in', async () => true)
  await vi.advanceTimersByTimeAsync(4000)
  let group: string | null = null
  void staying('!group:x', async () => 'in', async () => true).then(joined => { group = joined })
  await vi.advanceTimersByTimeAsync(0)
  expect(group).toBe('in')
})

it('puts one in although the list says only much later that they’re in', async () => {
  const {server, device} = world(ROOMS)
  void device({hearsAfter: 15_000, writesAfter: 1000}).accept('!a:x')
  await vi.advanceTimersByTimeAsync(500)
  await vi.advanceTimersByTimeAsync(1000)
  server.direct = []
  await vi.runAllTimersAsync()
  expect([server.direct, localStorage.length]).toEqual([['!a:x'], 0])
})

it.each([['fails', () => Promise.reject(new Error('offline'))], ['never ends', () => new Promise<never>(() => {})]])('puts one in with the next connection if the first request after a start %s', async (_, how) => {
  localStorage.setItem('achat.becomes-direct @me:x', '["!a:x"]')
  const {server, device} = world(ROOMS)
  server.joined.add('!a:x')
  const {data} = device()
  data.mockImplementationOnce(how)
  vi.spyOn(console, 'warn').mockImplementationOnce(() => {})
  await vi.runAllTimersAsync()
  expect(server.direct).toEqual([])
  connect()
  await vi.runAllTimersAsync()
  expect([server.direct, localStorage.length]).toEqual([['!a:x'], 0])
})

it('finishes one that comes while it still waits for another', async () => {
  localStorage.setItem('achat.becomes-direct @me:x', '["!a:x"]')
  const {server, device} = world(ROOMS)
  const {hear} = device()
  await vi.advanceTimersByTimeAsync(1000)
  localStorage.setItem('achat.becomes-direct @me:x', '["!a:x","!b:x"]')
  server.joined.add('!b:x')
  hear()
  connect()
  await vi.runAllTimersAsync()
  expect(server.direct).toEqual(['!b:x'])
})

describe('a chat with a friend that was begun on another device', () => {
  /** Before this device has heard of it. */
  const begin = async (more: Parameters<ReturnType<typeof world>['device']>[0] = {}) => {
    const {server, device} = world(ROOMS)
    const here = device(more)
    await vi.advanceTimersByTimeAsync(1000)
    server.joined.add(OLD)
    server.lists = {[ANN]: [OLD]}
    return {server, device, ...here}
  }

  it('stays direct when this one accepts an invitation', async () => {
    const {server, accept} = await begin()
    void accept('!a:x')
    await vi.runAllTimersAsync()
    expect(server.lists).toEqual({[ANN]: [OLD], [BOT]: ['!a:x']})
  })

  it('stays direct also when many are accepted, and when achat is closed in the middle', async () => {
    const {server, device, accept, close} = await begin({writesAfter: 1000})
    void accept('!a:x')
    await vi.advanceTimersByTimeAsync(500)
    close({sent: true})
    await vi.runAllTimersAsync()
    expect(server.lists[ANN]).toBeUndefined()
    const next = device()
    await vi.runAllTimersAsync()
    expect(server.lists).toEqual({[ANN]: [OLD], [BOT]: ['!a:x']})
    const all = (async () => { for (const id of ROOMS.slice(1)) await next.accept(id) })()
    await vi.runAllTimersAsync()
    await all
    expect([server.lists[ANN], server.direct.toSorted(), localStorage.length]).toEqual([[OLD], ROOMS, 0])
  })

  it('isn’t put back if somebody makes it a group meanwhile', async () => {
    const {server, hear, accept} = await begin({writesAfter: 1000})
    hear()
    await vi.advanceTimersByTimeAsync(1000)
    void accept('!a:x')
    await vi.advanceTimersByTimeAsync(1100)
    server.lists = {[BOT]: ['!a:x']}
    await vi.runAllTimersAsync()
    expect(server.lists).toEqual({[BOT]: ['!a:x']})
  })

  it.each([['fails', () => Promise.reject(new Error('busy'))], ['never ends', () => new Promise<never>(() => {})]])('is known to be at risk if looking at the list %s', async (_, how) => {
    const {data, mayJoin, accept} = await begin()
    data.mockImplementationOnce(how)
    void accept('!a:x')
    await vi.advanceTimersByTimeAsync(5000)
    expect(mayJoin).toHaveBeenCalledExactlyOnceWith(false)
    void accept('!b:x')
    await vi.runAllTimersAsync()
    expect(mayJoin).toHaveBeenLastCalledWith(true)
  })
})

it('leaves one a group that somebody made one, while other invitations still wait', async () => {
  const {server, device} = world(ROOMS)
  const {accept, hear} = device()
  void accept('!a:x')
  await vi.runAllTimersAsync()
  server.lists = {}
  hear()
  await vi.runAllTimersAsync()
  void accept('!b:x')
  await vi.runAllTimersAsync()
  expect(server.lists).toEqual({[BOT]: ['!b:x']})
})

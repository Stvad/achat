import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import type {ChatCore} from './core'
import {createStaysDirect, forgetBecomingDirect} from './staysDirect'

beforeEach(() => {
  localStorage.clear()
  vi.useFakeTimers()
})
afterEach(() => void vi.useRealTimers())

const BOT = '@bot:bridge.example.org'
/** The account on its server, and devices that hear from it a moment later. The engine writes its list of direct chats as it does: from what it
 *  heard last (`set_is_direct` in matrix-rust-sdk). */
const world = (ids: readonly string[], isDirect: (id: string) => boolean = () => true) => {
  const server = {joined: new Set<string>(), direct: [] as string[]}
  const device = ({hearsAfter = 300, writesAfter = 0, isNew = false, isSlow = false} = {}) => {
    const heard = {joined: new Set<string>(), direct: [] as string[]}
    const sync = () => {
      const [joined, direct] = [new Set(server.joined), [...server.direct]]
      setTimeout(() => Object.assign(heard, {joined, direct}), hearsAfter)
    }
    devices.push(sync)
    let isClosed = false
    const wait = (ms: number) => new Promise(resolve => { setTimeout(resolve, ms) })
    const tell = () => devices.forEach(each => each())
    const rooms = () => (isNew && !heard.joined.size ? [] : ids).map(room_id => ({room_id, room_kind: 'text', state: heard.joined.has(room_id) ? 'joined' : 'invited', is_direct: heard.joined.has(room_id) ? heard.direct.includes(room_id) : isDirect(room_id) && !isSlow}))
    const join = async (id: string) => {
      server.joined.add(id)
      tell()
      const mine = [...heard.direct]
      await wait(writesAfter)
      if (isClosed) return new Promise<never>(() => {})
      if (isDirect(id)) server.direct = [...new Set([...mine, id])]
      tell()
      return id
    }
    const setDirect = vi.fn(async ({room_id}: {room_id: string}) => {
      server.direct = [...server.direct, room_id]
      tell()
      return null
    })
    const eventsRaw = async ({room_id}: {room_id: string}) => [{sender: BOT, content: {membership: 'invite', is_direct: isDirect(room_id)}}]
    const data = vi.fn(async () => ({[BOT]: server.direct}))
    const staying = createStaysDirect({engine: {rpc: {account: {data, setDirect}, room_state: {eventsRaw}}}, userId: '@me:x', rooms, listed: Promise.resolve()} as unknown as ChatCore)
    sync()
    return {accept: (id: string) => staying(id, () => join(id)), setDirect, data, close: () => { isClosed = true }}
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

it('leaves a group a group, and asks nothing for it', async () => {
  const {server, device} = world(ROOMS, id => id !== '!b:x')
  const {accept, data} = device()
  void accept('!b:x')
  await vi.runAllTimersAsync()
  expect([server.direct, data.mock.calls.length]).toEqual([[], 0])
})

it('passes on what went wrong, and doesn’t keep the next one waiting for ever', async () => {
  const never = () => new Promise<never>(() => {})
  const staying = createStaysDirect({engine: {rpc: {account: {data: never}, room_state: {eventsRaw: async () => [{sender: BOT, content: {membership: 'invite', is_direct: true}}]}}}, userId: '@me:x', listed: Promise.resolve(), rooms: () => [{room_id: '!a:x', state: 'invited', is_direct: true}]} as unknown as ChatCore)
  await expect(staying('!a:x', async () => { throw new Error('no') })).rejects.toThrow('no')
  const next = staying('!a:x', async () => 'in')
  await vi.advanceTimersByTimeAsync(20_000)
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

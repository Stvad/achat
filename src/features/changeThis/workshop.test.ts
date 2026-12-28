import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import type {ChatApi, RoomSummary} from '@/chat/api'
import {standIn} from '@/chat/chat.testing'
import {markOfRoom} from '../../../shared/workshop'
import {forgetWorkshop, workshop} from './workshop'

const [REAL, FAKE, FRIENDS] = ['!real:x', '!fake:x', '!friends:x']
const room = (id: string, more: Partial<RoomSummary> = {}) => ({id, name: 'Workshop', invited: false, replaced: false, ...more}) as RoomSummary

let ends: (() => void)[]
/** What the Worker answers. */
let answer: () => Promise<unknown>
const asked = vi.fn()
beforeEach(() => {
  localStorage.clear()
  ends = []
  asked.mockClear()
  answer = async () => ({room: await markOfRoom(REAL)})
  vi.stubGlobal('fetch', async (address: string) => {
    asked(address)
    return Response.json(await answer())
  })
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})
afterEach(() => {
  ends.forEach(end => end())
  vi.unstubAllGlobals()
})

/** Somebody signs in who has these. */
const signIn = (rooms: readonly RoomSummary[], isReady = true) => {
  let [now, ready] = [rooms, isReady]
  const listeners = new Set<() => void>()
  const chat: ChatApi = standIn({ready: () => ready, rooms: () => now, room: id => now.find(each => each.id === id) ?? null, subscribe: listener => {
    listeners.add(listener)
    return () => void listeners.delete(listener)
  }})
  ends.push(workshop.start(chat))
  return {change: (next: readonly RoomSummary[]) => {
    ;[now, ready] = [next, true]
    listeners.forEach(listener => listener())
  }}
}
const settled = async () => {
  await vi.waitFor(() => expect(workshop.where()).not.toBe('looking'))
  return workshop.where()
}

it('finds it among one’s own on a new device, and sends nothing of theirs to find out', async () => {
  signIn([room(FRIENDS), room(REAL)])
  expect(workshop.where()).toBe('looking')
  expect(await settled()).toBe('in')
  expect(workshop.room()!.id).toBe(REAL)
  expect(asked.mock.calls).toEqual([['/claude/workshop']])
})

it('isn’t taken in by one that only looks like it', async () => {
  signIn([room(FAKE)])
  expect(await settled()).toBe('out')
  expect(workshop.room()).toBeNull()
})

it.each<[string, Partial<RoomSummary>]>([['an invitation', {invited: true}], ['one that was replaced', {replaced: true} as unknown as Partial<RoomSummary>]])('doesn’t count %s, where nothing can be sent', async (_, more) => {
  signIn([room(REAL, more)])
  expect(await settled()).toBe('out')
})

it('notices when somebody comes in, and when they leave, and says so', async () => {
  const told = vi.fn()
  ends.push(workshop.subscribe(told))
  const {change} = signIn([], false)
  await vi.waitFor(() => expect(localStorage).toHaveLength(1))
  expect(workshop.where(), 'before their conversations are there').toBe('looking')
  change([room(REAL)])
  await vi.waitFor(() => expect(workshop.where()).toBe('in'))
  told.mockClear()
  change([])
  expect(workshop.where()).toBe('out')
  expect(told).toHaveBeenCalled()
})

it('knows it without a connection from the time before, and not after signing out', async () => {
  signIn([room(REAL)])
  await settled()
  ends.splice(0).forEach(end => end())
  answer = async () => { throw new Error('No connection') }
  signIn([room(REAL)])
  expect(await settled()).toBe('in')
  ends.splice(0).forEach(end => end())
  localStorage.setItem('achat.asks-claude-in @me:x', FRIENDS) // of an achat that never ran since
  await forgetWorkshop()
  expect(localStorage).toHaveLength(0)
  signIn([room(REAL)])
  await vi.waitFor(() => expect(workshop.where()).toBe('unreachable'))
})

it.each([{}, {room: REAL}, {room: 5}, []])('takes %j for no answer, and can ask again', async wrong => {
  answer = async () => wrong
  signIn([room(REAL)])
  await vi.waitFor(() => expect(workshop.where()).toBe('unreachable'))
  answer = async () => ({room: await markOfRoom(REAL)})
  workshop.askAgain()
  expect(await settled()).toBe('in')
})

it('follows Claude to another conversation when it asks again, and says once there’s none', async () => {
  signIn([room(REAL), room(FRIENDS)])
  await settled()
  expect(workshop.room()!.id).toBe(REAL)
  answer = async () => ({room: await markOfRoom(FRIENDS)})
  workshop.askAgain()
  expect(workshop.room()!.id, 'meanwhile, what was known counts').toBe(REAL)
  await vi.waitFor(() => expect(workshop.room()?.id).toBe(FRIENDS))
  answer = async () => ({room: null})
  workshop.askAgain()
  await vi.waitFor(() => expect(workshop.where()).toBe('off'))
})

it('keeps nothing of an answer that comes after signing out, and asks anew for whoever is next', async () => {
  const late = Promise.withResolvers<unknown>()
  answer = () => late.promise
  signIn([room(REAL)])
  ends.splice(0).forEach(end => end())
  await forgetWorkshop()
  answer = async () => ({room: null})
  signIn([room(FRIENDS)])
  await vi.waitFor(() => expect(workshop.where()).toBe('off'))
  late.resolve({room: await markOfRoom(FRIENDS)})
  await vi.waitFor(() => expect(late.promise).resolves.toBeTruthy())
  await new Promise(resolve => { setTimeout(resolve) })
  expect([workshop.where(), localStorage.length]).toEqual(['off', 0])
})

it('asks again once there’s a connection', async () => {
  answer = async () => { throw new Error('No connection') }
  signIn([room(REAL)])
  await vi.waitFor(() => expect(workshop.where()).toBe('unreachable'))
  answer = async () => ({room: await markOfRoom(REAL)})
  dispatchEvent(new Event('online'))
  expect(await settled()).toBe('in')
})

it('drops what was picked by hand before achat could find it', async () => {
  localStorage.setItem('achat.asks-claude-in @me:x', FRIENDS)
  signIn([room(REAL)])
  await settled()
  expect(Object.keys(localStorage)).toEqual(['achat.asks-claude-in'])
})

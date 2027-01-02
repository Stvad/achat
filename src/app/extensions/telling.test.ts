import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import type {ChatApi} from '@/chat/api'
import {refusal, tooOften} from '@/chat/engine.testing'
import {createTelling} from './telling'

const [GARDEN, BALCONY, ME] = ['!garden:x', '!balcony:x', '@me:x']
const MINUTE_MS = 60_000
type On = Record<string, string | null>

/** What's on by what the person decided, by room. */
let inUse: Record<string, On | null>
/** Where they decided it on this device, and that's not told yet. It outlasts achat. */
let toTell: string[]
let opened: string[]
let isFollowing: boolean
let isLive: boolean
let reading: boolean
const calm = {invited: false, replaced: false, unreadInRoom: 0, quietNews: false, newOnlyInThreads: 0}
let room: typeof calm | null
/** What the conversations know of this person, by room. Null while that isn't known. */
let said: Record<string, On> | null
const hears: ChatApi['whoHas']['tell'] = async (roomId, on) => { said = {...said, [roomId]: Object.fromEntries(on)} }
const known: ChatApi['whoHas']['in'] = roomId => said && new Map(said[roomId] ? [[ME, toMap(said[roomId]) as ReadonlyMap<string, string>]] : [])
const [tell, whoHasIn] = [vi.fn(hears), vi.fn(known)]
const toMap = (on: On) => new Map(Object.entries(on))
const ends: (() => void)[] = []

const start = () => {
  ends.splice(0).forEach(end => end())
  const {look, end} = createTelling(
    {isFollowing: () => isFollowing, ofRooms: {
      inUse: () => new Map(Object.entries(inUse).map(([roomId, on]) => [roomId, on && toMap(on)])), opened: () => new Map(opened.map(roomId => [roomId, []])),
      toTell: () => toTell, told: roomId => { toTell = toTell.filter(other => other !== roomId) },
    }},
    {live: () => isLive, room: () => room as never, people: {me: ME}, reading: {sharing: () => ({reading, typing: true})}, whoHas: {in: whoHasIn, tell}},
  )
  ends.push(end)
  return {look, end}
}
const pass = (ms = 0) => vi.advanceTimersByTimeAsync(ms)
const told = () => tell.mock.calls.map(([roomId, on]) => [roomId, Object.fromEntries(on)])
/** Here, by hand. */
const decide = (roomId: string, on: On) => {
  inUse = {...inUse, [roomId]: on}
  toTell = [...new Set([...toTell, roomId])]
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.clearAllMocks()
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  ;[inUse, toTell, opened, isFollowing, isLive, reading, room, said] = [{[GARDEN]: {seeds: '$1', poll: null}}, [], [GARDEN], true, true, true, calm, {}]
})
afterEach(() => {
  ends.splice(0).forEach(end => end())
  vi.useRealTimers()
})

it('tells a chat that’s opened what’s on, once, and nothing if it knows that', async () => {
  const {look} = start()
  look()
  look()
  await pass()
  look()
  expect(told()).toEqual([[GARDEN, {seeds: '$1'}]])
  start().look() // as after a restart, or on another device
  expect(told()).toHaveLength(1)
})

it('tells a chat that wasn’t opened only what was decided here, also for the first time', async () => {
  ;[opened, inUse] = [[], {[GARDEN]: {seeds: '$1'}}]
  const {look} = start()
  look()
  inUse = {[GARDEN]: {seeds: '$2'}} // on another device, which tells it
  look()
  expect(told()).toEqual([])
  decide(BALCONY, {seeds: '$2'})
  look()
  await pass()
  expect([told(), toTell]).toEqual([[[BALCONY, {seeds: '$2'}]], []])
})

it('tells of what changes by itself in a chat that was opened, or on another device if that doesn’t tell it', async () => {
  const {look} = start()
  for (const on of [{seeds: '$1'}, {seeds: '$2'}, {seeds: null}, {seeds: null, poll: '$3'}] as On[]) {
    inUse = {[GARDEN]: on}
    look()
    await pass(10_000)
  }
  expect(told()).toEqual([{seeds: '$1'}, {seeds: '$2'}, {}, {poll: '$3'}].map(on => [GARDEN, on]))
  inUse = {[GARDEN]: {seeds: '$4'}}
  look()
  await pass(9000)
  said = {[GARDEN]: {seeds: '$4'}}
  await pass(5000)
  expect(told(), 'the other one did').toHaveLength(4)
})

it('says nothing where none was ever on, and where one is only gone', () => {
  decide(GARDEN, {seeds: null})
  const {look} = start()
  look()
  expect(toTell, 'nothing is left to tell').toEqual([])
  said = {[GARDEN]: {seeds: '$1', poll: '$2'}}
  inUse = {[BALCONY]: {}, [GARDEN]: {poll: '$2'}}
  look()
  expect(told()).toEqual([])
})

it('waits for the connection, the account’s list, and what the chat knows', () => {
  const {look} = start()
  isLive = false
  look()
  ;[isLive, isFollowing] = [true, false]
  look()
  ;[isFollowing, said] = [true, null]
  look()
  expect(told()).toEqual([])
  said = {}
  look()
  expect(told()).toEqual([[GARDEN, {seeds: '$1'}]])
})

it('says nothing while this device doesn’t know what’s on, in a chat that was left, and in one that’s closed', () => {
  const {look} = start()
  decide(GARDEN, {seeds: '$1'})
  const now = inUse
  inUse = {[GARDEN]: null}
  look()
  inUse = now
  for (room of [null, {...calm, invited: true}, {...calm, replaced: true}]) look()
  expect(told()).toEqual([])
  room = calm
  look()
  expect(told()).toHaveLength(1)
})

it('waits until the chat is read, except for its threads', () => {
  const {look} = start()
  for (room of [{...calm, unreadInRoom: 1}, {...calm, quietNews: true}, {...calm, unreadInRoom: 1, newOnlyInThreads: 2}]) look()
  expect(told()).toEqual([])
  room = {...calm, quietNews: true, newOnlyInThreads: 2}
  look()
  expect(told()).toEqual([[GARDEN, {seeds: '$1'}]])
})

it('tells for whoever reads in private only what they decide, and not what comes by itself once they open the chat', async () => {
  reading = false
  const {look} = start()
  look()
  inUse = {[GARDEN]: {seeds: '$2', poll: null}}
  look()
  reading = true // what was read before that stays their own business
  look()
  await pass(10_000)
  expect(told()).toEqual([])
  reading = false
  decide(GARDEN, {seeds: '$2', poll: '$3'})
  look()
  await pass()
  expect(told()).toEqual([[GARDEN, {seeds: '$2', poll: '$3'}]])
})

it('doesn’t tell what came by itself any more once they read in private', () => {
  const {look} = start()
  room = {...calm, unreadInRoom: 1}
  look()
  ;[room, reading] = [calm, false]
  look()
  expect(told()).toEqual([])
})

it('tells after a restart what was decided before, also for whoever reads in private', async () => {
  ;[reading, isLive] = [false, false]
  said = {[GARDEN]: {seeds: '$1'}}
  decide(GARDEN, {seeds: null})
  start().look()
  isLive = true
  start().look()
  await pass()
  expect([told(), toTell]).toEqual([[[GARDEN, {}]], []])
})

it('corrects what another device tells that isn’t so any more, but not for ever', async () => {
  const {look} = start()
  look()
  await pass()
  for (let i = 0; i < 6; i++) {
    said = {[GARDEN]: {seeds: '$0'}}
    look()
    await pass(9999)
    expect(told(), 'not at once').toHaveLength(Math.min(1 + i, 3))
    await pass(1)
  }
  expect(told()).toEqual(Array(3).fill([GARDEN, {seeds: '$1'}]))
  inUse = {[GARDEN]: {seeds: '$2'}}
  look()
  await pass(10_000)
  expect(told().at(-1)).toEqual([GARDEN, {seeds: '$2'}])
})

it('asks once more right before it goes out, and goes on once that’s read', async () => {
  const {look} = start()
  const asked: boolean[] = []
  decide(GARDEN, {seeds: '$1'})
  tell.mockImplementationOnce(async (_, __, may) => {
    const before = may()
    room = {...calm, unreadInRoom: 1}
    asked.push(before, may())
    throw new Error('not any more')
  })
  look()
  await pass(5000)
  expect(asked).toEqual([true, false])
  expect([told().length, toTell]).toEqual([1, [GARDEN]])
  tell.mockImplementationOnce(async () => { room = {...calm, unreadInRoom: 1} }) // it went out with something else, and without this
  room = calm
  look()
  await pass()
  expect([told().length, toTell]).toEqual([2, [GARDEN]])
  room = calm
  look()
  await pass()
  expect([told().length, toTell, said]).toEqual([3, [], {[GARDEN]: {seeds: '$1'}}])
})

it('doesn’t go on with what there’s no room for', async () => {
  tell.mockImplementation(async () => {})
  decide(GARDEN, {seeds: '$1'})
  ;[opened, room] = [[], calm]
  const {look} = start()
  look()
  await pass(MINUTE_MS)
  expect([told().length, toTell]).toEqual([1, []])
  tell.mockReset().mockImplementation(hears)
})

it('tells what they decide while it’s telling the one before', async () => {
  const sending = Promise.withResolvers<void>()
  tell.mockReturnValueOnce(sending.promise)
  const {look} = start()
  decide(GARDEN, {seeds: '$1'})
  look()
  decide(GARDEN, {seeds: null})
  look()
  expect(told()).toEqual([[GARDEN, {seeds: '$1'}]])
  said = {[GARDEN]: {seeds: '$1'}}
  sending.resolve()
  await pass()
  expect([told().slice(1), toTell]).toEqual([[[GARDEN, {}]], []])
})

it('tells many chats one after the other, and asks only a few at once what they know', async () => {
  const many = Array.from({length: 12}, (_, i) => `!${i}:x`)
  many.forEach(id => decide(id, {seeds: '$1'}))
  said = null
  const {look} = start()
  opened = []
  look()
  expect(new Set(whoHasIn.mock.calls.map(([id]) => id)).size).toBe(5)
  said = {}
  look()
  await pass()
  expect(told()).toHaveLength(1)
  await pass(5000)
  expect(told()).toHaveLength(2)
  await pass(50_000)
  expect([told().map(([id]) => id), toTell]).toEqual([many, []])
})

it('isn’t held up by chats that don’t say what they know', async () => {
  const many = Array.from({length: 7}, (_, i) => `!${i}:x`)
  many.forEach(id => decide(id, {seeds: '$1'}))
  opened = []
  whoHasIn.mockImplementation(roomId => (many.indexOf(roomId) < 5 ? null : new Map()))
  const {look} = start()
  look()
  await pass(29_000)
  look()
  expect(new Set(whoHasIn.mock.calls.map(([id]) => id)).size).toBe(5)
  await pass(20_000)
  expect(told().map(([id]) => id)).toEqual(many.slice(5))
  whoHasIn.mockReset().mockImplementation(known)
})

it('tells nothing by itself any more that waits to go out when they begin to read in private', async () => {
  const asked: boolean[] = []
  tell.mockImplementationOnce(async (_, __, may) => {
    reading = false
    asked.push(may())
    decide(GARDEN, {seeds: '$1'})
    asked.push(may())
  })
  start().look()
  await pass()
  expect(asked, 'only what they’ve decided').toEqual([false, true])
})

it('tries again as often with what’s decided after it gave up', async () => {
  tell.mockRejectedValue(new Error('in vain'))
  const {look} = start()
  look()
  await pass(600 * MINUTE_MS)
  expect(told()).toHaveLength(5)
  decide(GARDEN, {seeds: '$7'})
  look()
  await pass(600 * MINUTE_MS)
  expect(told()).toHaveLength(10)
  tell.mockReset().mockImplementation(hears)
})

it('tries again, rarer each time and not for ever, and sooner with a new connection', async () => {
  tell.mockRejectedValue(new Error('in vain'))
  const {look} = start()
  look()
  await pass()
  look()
  look()
  expect(vi.getTimerCount(), 'one clock for all').toBe(1)
  await pass(MINUTE_MS - 1)
  expect(told()).toHaveLength(1)
  await pass(1)
  expect(told()).toHaveLength(2)
  isLive = false
  look()
  isLive = true
  look()
  await pass()
  look()
  expect(told()).toHaveLength(3)
  await pass(600 * MINUTE_MS)
  expect(told()).toHaveLength(5)
  isLive = false
  look()
  isLive = true
  look()
  expect(told(), 'not once more').toHaveLength(5)
  decide(GARDEN, {seeds: '$7'})
  look()
  expect(told().at(-1), 'but what’s decided since').toEqual([GARDEN, {seeds: '$7'}])
  tell.mockReset().mockImplementation(hears)
})

it('leaves it where the server says no, and waits as long as it says', async () => {
  tell.mockRejectedValueOnce(tooOften(20_000)).mockRejectedValueOnce(refusal(403))
  const {look} = start()
  look()
  await pass(19_999)
  look()
  expect(told()).toHaveLength(1)
  await pass(1)
  expect(told()).toHaveLength(2)
  await pass(600 * MINUTE_MS)
  expect(told()).toHaveLength(2)
})

it('tells it once more where nobody knows whether the one before got there', async () => {
  tell.mockRejectedValueOnce(new Error('No answer in time.'))
  decide(GARDEN, {seeds: '$1'})
  const {look} = start()
  look()
  await pass()
  decide(GARDEN, {seeds: null})
  look()
  await pass()
  expect(told()).toEqual([[GARDEN, {seeds: '$1'}], [GARDEN, {}]])
})

it('ends with achat', async () => {
  tell.mockRejectedValueOnce(new Error('in vain'))
  const {look, end} = start()
  look()
  await pass()
  end()
  look()
  await pass(600 * MINUTE_MS)
  expect(told()).toHaveLength(1)
})

it('can be called by what it changes itself', () => {
  const {look} = start()
  tell.mockImplementationOnce(async () => look())
  look()
  expect(told()).toHaveLength(1)
})

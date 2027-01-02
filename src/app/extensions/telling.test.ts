import {beforeEach, expect, it, vi} from 'vitest'
import {createTelling} from './telling'

const [GARDEN, BALCONY, ME] = ['!garden:x', '!balcony:x', '@me:x']
type On = Record<string, string | null>

/** What the person decided, by room. */
let decided: Record<string, On | null>
let opened: string[]
let isFollowing: boolean
let isLive: boolean
let reading: boolean
const calm = {invited: false, replaced: false, unreadInRoom: 0, quietNews: false, newOnlyInThreads: 0}
let room: typeof calm | null
/** What the conversations know of this person, by room. Null while that isn't known. */
let said: Record<string, On> | null
const tell = vi.fn(async (roomId: string, on: ReadonlyMap<string, string>) => { said = {...said, [roomId]: Object.fromEntries(on)} })
const toMap = (on: On) => new Map(Object.entries(on))

const start = () => createTelling(
  {isFollowing: () => isFollowing, ofRooms: {inUse: () => new Map(Object.entries(decided).map(([roomId, on]) => [roomId, on && toMap(on)])), opened: () => new Map(opened.map(roomId => [roomId, []]))}},
  {
    live: () => isLive, room: () => room as never, people: {me: ME}, reading: {sharing: () => ({reading, typing: true})},
    whoHas: {in: roomId => said && new Map(said[roomId] ? [[ME, toMap(said[roomId]) as ReadonlyMap<string, string>]] : []), tell},
  },
)
const told = () => tell.mock.calls.map(([roomId, on]) => [roomId, Object.fromEntries(on)])

beforeEach(() => {
  tell.mockClear()
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  ;[decided, opened, isFollowing, isLive, reading, room, said] = [{[GARDEN]: {seeds: '$1', poll: null}}, [GARDEN], true, true, true, calm, {}]
})

it('tells a chat that’s opened what’s on, once, and nothing if it knows that', () => {
  const {look} = start()
  look()
  look()
  expect(told()).toEqual([[GARDEN, {seeds: '$1'}]])
  start().look() // as after a restart, or on another device
  expect(told()).toHaveLength(1)
})

it('tells nothing of a chat that wasn’t opened, until something is decided there', () => {
  opened = []
  const {look} = start()
  look()
  expect(told()).toEqual([])
  decided = {...decided, [GARDEN]: {seeds: '$2', poll: null}}
  look()
  expect(told()).toEqual([[GARDEN, {seeds: '$2'}]])
})

it('tells of another version, of an off and of one more', () => {
  const {look} = start()
  for (const on of [{seeds: '$1'}, {seeds: '$2'}, {seeds: null}, {seeds: null, poll: '$3'}] as On[]) {
    decided = {[GARDEN]: on}
    look()
  }
  expect(told()).toEqual([{seeds: '$1'}, {seeds: '$2'}, {}, {poll: '$3'}].map(on => [GARDEN, on]))
})

it('says nothing where none was ever on, and where one is only gone', () => {
  decided = {[GARDEN]: {seeds: null}}
  const {look} = start()
  look()
  said = {[GARDEN]: {seeds: '$1', poll: '$2'}}
  decided = {[BALCONY]: {}, [GARDEN]: {poll: '$2'}}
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
  decided = {[GARDEN]: null}
  look()
  decided = {[GARDEN]: {seeds: '$1'}}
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

it('doesn’t tell by itself for whoever reads in private, only once they decide something', () => {
  reading = false
  const {look} = start()
  look()
  expect(told()).toEqual([])
  decided = {[GARDEN]: {seeds: '$2', poll: null}}
  look()
  expect(told()).toEqual([[GARDEN, {seeds: '$2'}]])
})

it('tells what was decided without a connection, also for whoever reads in private', () => {
  ;[reading, isLive] = [false, false]
  const {look} = start()
  look()
  decided = {[GARDEN]: {seeds: null, poll: '$4'}}
  look()
  isLive = true
  look()
  expect(told()).toEqual([[GARDEN, {poll: '$4'}]])
})

it('tries again once there’s a connection again, and not before', async () => {
  tell.mockRejectedValueOnce(new Error('offline'))
  const {look} = start()
  look()
  await Promise.resolve()
  look()
  expect(told()).toHaveLength(1)
  isLive = false
  look()
  isLive = true
  look()
  look()
  expect(told()).toEqual([[GARDEN, {seeds: '$1'}], [GARDEN, {seeds: '$1'}]])
})

it('can be called by what it changes itself', () => {
  const {look} = start()
  tell.mockImplementationOnce(async () => look())
  look()
  expect(told()).toHaveLength(1)
})

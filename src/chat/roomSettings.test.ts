import {afterEach, expect, it, vi} from 'vitest'
import type {RoomPerson} from './api'
import type {ChatCore} from './core'
import {createRoomSettings} from './roomSettings'

type Rights = {can_kick?: boolean; can_ban?: boolean; can_change_power_levels?: boolean; own_power_level: number}
const settings = (members: object) => createRoomSettings({engine: {rpc: {members}}} as unknown as ChatCore)
const allowed = (rights: Rights) => settings({permissions: async () => ({can_kick: true, can_ban: true, can_change_power_levels: true, ...rights})}).allowed('!r:x')
const person = (level: number, over: Partial<RoomPerson> = {}) => ({level, role: level >= 100 ? 'admin' : level >= 50 ? 'moderator' : null, me: false, banned: false, ...over}) as RoomPerson
const CREATOR = 2 ** 53

it.each(['remove', 'ban'] as const)('offers to %s only people with less say than you', async act => {
  const may = (await allowed({own_power_level: 50}))[act]
  expect([person(0), person(50), person(100), person(0, {me: true}), person(0, {banned: true})].map(may)).toEqual([true, false, false, false, false])
  expect((await allowed({own_power_level: 50, can_kick: false, can_ban: false}))[act](person(0))).toBe(false)
})

it('offers to lift a ban only to whoever could have made it', async () => {
  const banned = person(0, {banned: true})
  expect((await allowed({own_power_level: 50})).unban(banned)).toBe(true)
  expect((await allowed({own_power_level: 50})).unban(person(50, {banned: true}))).toBe(false)
  expect((await allowed({own_power_level: 50})).unban(person(0))).toBe(false)
  expect((await allowed({own_power_level: 50, can_ban: false})).unban(banned)).toBe(false)
  expect((await allowed({own_power_level: 50, can_kick: false})).unban(banned), 'the server asks for both').toBe(false)
})

it('offers roles up to your own, for people below you', async () => {
  const admin = await allowed({own_power_level: 100})
  expect(admin.roles(person(0))).toEqual(['admin', 'moderator'])
  expect(admin.roles(person(50))).toEqual(['admin', 'member'])
  expect(admin.roles(person(75)), 'one between is taken for the lower').toEqual(['admin', 'member'])
  expect(admin.roles(person(100))).toEqual([])
  expect(admin.roles(person(-1)), 'who was silenced can be let speak again').toEqual(['admin', 'moderator', 'member'])
  expect((await allowed({own_power_level: 50})).roles(person(0)), 'where moderators may change roles').toEqual(['moderator'])
  expect((await allowed({own_power_level: 100, can_change_power_levels: false})).roles(person(0))).toEqual([])
  expect(admin.roles(person(0, {banned: true}))).toEqual([])
})

it('lets you give up a role, but not take a higher one', async () => {
  expect((await allowed({own_power_level: 100})).roles(person(100, {me: true}))).toEqual(['moderator', 'member'])
  expect((await allowed({own_power_level: 50})).roles(person(50, {me: true}))).toEqual(['member'])
  expect((await allowed({own_power_level: 0})).roles(person(0, {me: true}))).toEqual([])
})

it('knows that whoever made the room stays above everyone', async () => {
  const creator = await allowed({own_power_level: CREATOR})
  expect(creator.roles(person(100))).toEqual(['moderator', 'member'])
  expect(creator.roles(person(CREATOR, {me: true}))).toEqual([])
  expect([creator.canTakeBack('admin'), (await allowed({own_power_level: 100})).canTakeBack('admin')]).toEqual([true, false])
  expect(creator.roles(person(CREATOR))).toEqual([])
  expect((await allowed({own_power_level: 100})).ban(person(CREATOR))).toBe(false)
})

it('says what a role may do by the rules of that room', async () => {
  const powers = (over: object = {}) => settings({powerLevels: async () => ({kick: 50, ban: 50, redact: 50, state_default: 50, events: {'m.room.power_levels': 100}, ...over})}).powers('!r:x')
  const usual = await powers()
  expect(usual('admin')).toEqual(['remove', 'ban', 'delete', 'change', 'roles'])
  expect(usual('moderator')).toEqual(['remove', 'ban', 'delete', 'change'])
  expect(usual('member')).toEqual([])
  expect(usual(person(CREATOR))).toHaveLength(5)
  const own = await powers({kick: 75, redact: 100, events: {'m.room.name': 0, 'm.room.avatar': 75}})
  expect(own('moderator'), 'banning doesn’t need the right to remove').toEqual(['ban', 'roles'])
  expect(own(person(75))).toEqual(['remove', 'ban', 'change', 'roles'])
})

afterEach(() => void vi.useRealTimers())

it('gives a role only once the last one has come back, because the engine sends all of them each time', async () => {
  vi.useFakeTimers()
  let known = 0
  const setUserPowerLevel = vi.fn(async () => null)
  const {setRole} = settings({setUserPowerLevel, member: async () => ({power_level: known})})
  const ended = vi.fn()
  void setRole('!r:x', '@bea:x', 'moderator').then(ended)
  await vi.advanceTimersByTimeAsync(1000)
  expect(setUserPowerLevel).toHaveBeenCalledExactlyOnceWith({room_id: '!r:x', user_id: '@bea:x', power_level: 50})
  expect(ended).not.toHaveBeenCalled()
  known = 50
  await vi.advanceTimersByTimeAsync(1000)
  expect(ended).toHaveBeenCalled()
})

it('doesn’t wait for that forever', async () => {
  vi.useFakeTimers()
  const ended = vi.fn()
  void settings({setUserPowerLevel: async () => null, member: async () => { throw new Error('gone') }}).setRole('!r:x', '@bea:x', 'admin').then(ended)
  await vi.advanceTimersByTimeAsync(60_000)
  expect(ended).toHaveBeenCalled()
})

it('changes one role at a time in a room, because the second would undo the first', async () => {
  vi.useFakeTimers()
  const levels: Record<string, number> = {}
  const setUserPowerLevel = vi.fn(async ({user_id}: {user_id: string}) => { if (user_id === '@bad:x') throw new Error('no') })
  const {setRole} = settings({setUserPowerLevel, member: async ({user_id}: {user_id: string}) => ({power_level: levels[user_id]})})
  const sentTo = () => setUserPowerLevel.mock.calls.map(([{user_id}]) => user_id)
  void setRole('!r:x', '@ann:x', 'admin')
  void setRole('!r:x', '@bad:x', 'admin').catch(() => {})
  void setRole('!r:x', '@bea:x', 'admin')
  void setRole('!other:x', '@cat:x', 'admin')
  await vi.advanceTimersByTimeAsync(1000)
  expect(sentTo()).toEqual(['@ann:x', '@cat:x'])
  levels['@ann:x'] = 100
  await vi.advanceTimersByTimeAsync(1000)
  expect(sentTo(), 'one that fails holds up nobody').toEqual(['@ann:x', '@cat:x', '@bad:x', '@bea:x'])
})

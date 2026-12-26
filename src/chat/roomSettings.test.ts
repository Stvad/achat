import {expect, it} from 'vitest'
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
  const own = await powers({kick: 75, redact: 100, events: {'m.room.name': 0}})
  expect(own('moderator'), 'a ban also removes').toEqual(['change', 'roles'])
  expect(own(person(75))).toEqual(['remove', 'ban', 'change', 'roles'])
})

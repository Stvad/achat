import {afterEach, expect, it, vi} from 'vitest'
import type {Role, RoomPerson} from './api'
import type {ChatCore} from './core'
import {createRoomSettings} from './roomSettings'

vi.mock('./shrink', () => ({toSquarePicture: async () => new Blob(['cut'])}))

type Rights = {can_kick?: boolean; can_ban?: boolean; can_change_power_levels?: boolean; own_power_level: number}
const settings = (members: object) => createRoomSettings({engine: {rpc: {members}}} as unknown as ChatCore)
const allowed = (rights: Rights, levels: object = {}) => settings({
  permissions: async () => ({can_kick: true, can_ban: true, can_change_power_levels: true, ...rights}), powerLevels: async () => ({state_default: 50, events: {}, ...levels}),
}).allowed('!r:x')
const person = (level: number, over: Partial<RoomPerson> = {}) => ({level, role: level >= 100 ? 'admin' : level >= 50 ? 'moderator' : null, me: false, banned: false, ...over}) as RoomPerson
const CREATOR = 2 ** 53

it.each(['remove', 'ban'] as const)('offers to %s only people with less say than you', async act => {
  const may = (await allowed({own_power_level: 50}))[act]
  expect([person(0), person(50), person(100), person(0, {me: true}), person(0, {banned: true})].map(may)).toEqual([true, false, false, false, false])
  expect((await allowed({own_power_level: 50, can_kick: false, can_ban: false}))[act](person(0))).toBe(false)
})

it('lets whoever may set the name change what a room is called, how it looks and what it’s about', async () => {
  const may = async (own_power_level: number, levels?: object) => (await allowed({own_power_level}, levels)).change
  expect(await Promise.all([0, 49, 50, 100, CREATOR].map(own => may(own)))).toEqual([false, false, true, true, true])
  const own = {events: {'m.room.name': 75, 'm.room.topic': 0}}
  expect(await Promise.all([50, 75].map(level => may(level, own)))).toEqual([false, true])
  expect(await may(0, {events: {'m.room.name': 0}})).toBe(true)
  expect(await may(CREATOR, {state_default: Number.MAX_SAFE_INTEGER}), 'nothing is out of reach for whoever made it').toBe(true)
})

it('takes a room for open to all unless its rule says that somebody has to let them in', () => {
  const isOpen = (join_rule: string | null) => createRoomSettings({engine: {rpc: {}}, rooms: () => [{room_id: '!r:x', join_rule}]} as unknown as ChatCore).isOpenToAll('!r:x')
  expect(['invite', 'private', 'knock'].map(isOpen)).toEqual([false, false, false])
  expect(['public', 'restricted', 'knock_restricted'].map(isOpen)).toEqual([true, true, true])
  expect(['unknown', null].map(isOpen), 'not loaded yet, or a rule that the engine has no name for').toEqual([null, null])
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

/** A server that others use too, and what this device has heard from it. */
const server = (users: Record<string, unknown>, rest: object = {}) => {
  const content: {users: Record<string, unknown>} & Record<string, unknown> = {users, ...rest}
  const heard: Record<string, unknown> = {...users}
  const sendEvent = vi.fn(async ({room_id, content: sent}: {room_id: string; content: typeof content}) => {
    if (sent.users['@bad:x']) throw new Error('no')
    if (room_id !== '!r:x') return
    for (const key of Object.keys(content)) delete content[key]
    Object.assign(content, sent)
  })
  const fullState = vi.fn(async (): Promise<unknown> => [null, {type: 'm.room.power_levels', state_key: 'x', content: {}}, {type: 'm.room.power_levels', state_key: '', content: {...content}}])
  const members = {member: async ({user_id}: {user_id: string}) => ({power_level: heard[user_id] ?? 0})}
  const {setRole} = createRoomSettings({engine: {rpc: {members, room_state: {fullState, sendEvent}}}} as unknown as ChatCore)
  return {content, heard, sendEvent, fullState, give: (id: string, role: Role, level = 0, room = '!r:x') => setRole(room, person(level, {id, name: id.slice(1, 4)}), role)}
}

it('changes one person’s role and nothing else, also when somebody changed another one meanwhile', async () => {
  const {content, heard, give} = server({'@me:x': 100, '@ann:x': 100}, {users_default: 0, kick: 75, 'org.example.own': {a: 1}})
  content.users = {'@me:x': 100, '@dan:x': '50'}
  heard['@bea:x'] = 50
  await give('@bea:x', 'moderator')
  expect(content).toEqual({users: {'@me:x': 100, '@dan:x': '50', '@bea:x': 50}, users_default: 0, kick: 75, 'org.example.own': {a: 1}})
})

it('changes nothing for someone whose role has changed meanwhile, or when it can’t be read', async () => {
  const {content, sendEvent, fullState, give} = server({'@ann:x': 100, '@old:x': '50'}, {users_default: 10})
  await expect(give('@ann:x', 'admin', 50)).rejects.toThrow('ann has changed meanwhile')
  await expect(give('@bea:x', 'moderator', 0)).rejects.toThrow('meanwhile')
  for (const state of [[], [{type: 'm.room.power_levels', state_key: '', content: []}]]) {
    fullState.mockResolvedValueOnce(state)
    await expect(give('@ann:x', 'member', 100)).rejects.toThrow('didn’t say')
  }
  fullState.mockRejectedValueOnce(new Error('offline'))
  await expect(give('@ann:x', 'member', 100)).rejects.toThrow('offline')
  expect(sendEvent).not.toHaveBeenCalled()
  vi.useFakeTimers()
  void give('@old:x', 'admin', 50)
  void give('@bea:x', 'moderator', 10)
  await vi.advanceTimersByTimeAsync(30_000)
  expect(content.users).toEqual({'@ann:x': 100, '@old:x': 100, '@bea:x': 50})
})

it('ends once the change has come back, but doesn’t wait for that forever', async () => {
  vi.useFakeTimers()
  const {heard, sendEvent, give} = server({})
  const [ended, given] = [vi.fn(), vi.fn()]
  void give('@bea:x', 'moderator').then(ended)
  await vi.advanceTimersByTimeAsync(1000)
  expect(sendEvent).toHaveBeenCalledOnce()
  expect(ended).not.toHaveBeenCalled()
  heard['@bea:x'] = 50
  await vi.advanceTimersByTimeAsync(1000)
  expect(ended).toHaveBeenCalled()
  void give('@ann:x', 'admin').then(given)
  await vi.advanceTimersByTimeAsync(60_000)
  expect(given).toHaveBeenCalled()
})

it('changes one role at a time in a room, because the second would undo the first', async () => {
  vi.useFakeTimers()
  const {heard, sendEvent, give} = server({})
  const sent = () => sendEvent.mock.calls.map(([{content}]) => Object.keys(content.users).join())
  void give('@ann:x', 'admin')
  void give('@bad:x', 'admin').catch(() => {})
  void give('@bea:x', 'admin')
  void give('@cat:x', 'admin', 0, '!other:x')
  await vi.advanceTimersByTimeAsync(1000)
  expect(sent()).toHaveLength(2)
  heard['@ann:x'] = 100
  await vi.advanceTimersByTimeAsync(1000)
  expect(sent(), 'one that fails holds up nobody').toHaveLength(4)
  expect(sent().at(-1)).toContain('@ann:x')
  expect(sent().at(-1)).not.toContain('@bad:x')
})

it.each([
  ['read', 'nothing was changed', ({fullState}: ReturnType<typeof server>) => fullState.mockReturnValueOnce(new Promise(() => {}))],
  ['change', 'would undo any role you change here before then', ({sendEvent}: ReturnType<typeof server>) => sendEvent.mockReturnValueOnce(new Promise(() => {}))],
] as const)('says so when the server never answers the request to %s it, and goes on with the next', async (_, message, hangs) => {
  vi.useFakeTimers()
  const world = server({})
  hangs(world)
  const failed = vi.fn()
  world.give('@ann:x', 'admin').catch(failed)
  void world.give('@bea:x', 'admin')
  await vi.advanceTimersByTimeAsync(20_000)
  expect(failed, 'a slow one may take its time').not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(20_000)
  expect(failed.mock.calls[0][0]).toMatchObject({message: expect.stringContaining(message) as string})
  expect(world.content.users).toEqual({'@bea:x': 100})
})

it('knows who may mention everyone, by the rules of the room', async () => {
  const levels: Record<string, number> = {'@me:x': 50, '@bea:x': 0}
  const may = (needed: number, id?: string) => createRoomSettings({userId: '@me:x', engine: {rpc: {
    members: {member: async ({user_id}: {user_id: string}) => (user_id in levels ? {power_level: levels[user_id]} : null), powerLevels: async () => ({notifications_room: needed, users_default: 10})},
  }}} as unknown as ChatCore).mayMentionEveryone('!r:x', id)
  expect([await may(50), await may(51), await may(50, '@bea:x'), await may(0, '@bea:x')]).toEqual([true, false, false, true])
  expect([await may(10, '@gone:x'), await may(11, '@gone:x')], 'who isn’t known has the usual rights').toEqual([true, false])
})

it('gives a room only the cut picture, because a file can say where it was taken, and takes it away', async () => {
  const setAvatar = vi.fn(async () => {})
  const upload = vi.fn<(picture: Blob) => Promise<string>>(async () => 'mxc://x/cut')
  const {setPicture} = createRoomSettings({engine: {rpc: {room_state: {setAvatar}}, upload}} as unknown as ChatCore)
  await setPicture('!r:x', new File(['with a place'], 'lake.jpg'))
  expect(await upload.mock.calls[0][0].text()).toBe('cut')
  expect(setAvatar).toHaveBeenLastCalledWith({room_id: '!r:x', url: 'mxc://x/cut'})
  await setPicture('!r:x', null)
  expect(upload).toHaveBeenCalledOnce()
  expect(setAvatar).toHaveBeenLastCalledWith({room_id: '!r:x', url: null})
})

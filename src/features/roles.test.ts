import {expect, it, vi} from 'vitest'
import {answer, answering, asked} from '@/app/ask.testing'
import {actionsFacet, type PersonAction, type Place} from '@/app/extensionPoints'
import type {Power, Role, RoomPerson, RoomSummary} from '@/chat/api'
import {standIn} from '@/chat/chat.testing'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {leave, peopleFeature} from './people'
import {rolesFeature, setRole, whatChanges} from './roles'

const ADMIN: Power[] = ['remove', 'ban', 'delete', 'change', 'roles']
const MODERATOR: Power[] = ['remove', 'ban', 'delete', 'change']
const bea = {id: '@bea:x', name: 'Bea', me: false, level: 0} as RoomPerson
const me = {id: '@me:x', name: 'Me', me: true, level: 100} as RoomPerson
const usual = {person: bea, room: 'Lake', now: [], undo: 'you' as const}

it('says what someone can do then, by the rules of that room', () => {
  expect(whatChanges({...usual, role: 'moderator', then: MODERATOR})).toEqual({title: 'Make Bea a moderator of “Lake”?', id: '@bea:x', about: expect.arrayContaining(['They can then remove people, ban them, delete what others wrote and change the name and picture.']), yes: 'Make moderator', isForGood: false})
  expect(whatChanges({...usual, role: 'moderator', then: ['ban']}).about).toContain('They can then ban people.')
  expect(whatChanges({...usual, role: 'moderator', then: []}).about!.filter(Boolean)).toEqual(['Here the new role allows the same as the one before.'])
})

it('says what someone can’t do any more', () => {
  expect(whatChanges({...usual, role: 'moderator', now: ADMIN, then: MODERATOR}).about!.filter(Boolean)).toEqual(['They can then no longer change who has which role.'])
})

/** What's asked, and what's done, when `others` are there too. By default, moderators may change roles. */
const give = async (person: RoomPerson, role: Role, others: Partial<RoomPerson>[], {own = 100, needed = 50, words}: {own?: number; needed?: number; words?: string} = {}) => {
  const people = [{...me, level: own}, ...(person.me ? [] : [person]), ...others.map((other, i) => ({...bea, id: `@other${i}:x`, ...other}))]
  const set = vi.fn(async () => {})
  const LEVEL = {admin: 100, moderator: 50, member: 0}
  const chat = standIn({
    people: {inRoom: async () => people.map(each => ({...each}))},
    roomSettings: {
      setRole: set, allowed: async () => ({canTakeBack: (given: Role, by?: RoomPerson) => LEVEL[given] < (by?.level ?? own)}),
      powers: async () => (who: Role | RoomPerson) => ((typeof who === 'string' ? LEVEL[who] : who.level) >= needed ? ADMIN : []),
    },
  })
  const yes = {admin: 'Make admin', moderator: person.me ? 'Become a moderator' : 'Make moderator', member: person.me ? 'Give up your role' : 'Take the role away'}[role]
  const {question} = await answering(words ?? yes, () => setRole(person, role, {chat, room: {id: '!r:x', name: 'Lake'} as RoomSummary} as Place<'person'>))
  return {asked: question, set}
}
const CREATOR = 2 ** 53

const NOT_YOU = 'You can’t take this back yourself'
const ONLY_THEY = 'only they can give it up'
const NOBODY = 'Nobody else here could give it back'

it('says who could take it back', async () => {
  const usually = (await give(bea, 'moderator', [])).asked
  for (const words of [NOT_YOU, ONLY_THEY]) expect(usually).not.toContain(words)
  expect((await give(bea, 'admin', [])).asked).toContain(ONLY_THEY)
  expect((await give(bea, 'admin', [{level: 100}])).asked, 'an equal can’t').toContain(ONLY_THEY)
  expect((await give(bea, 'admin', [{level: CREATOR, invited: true}])).asked, 'who isn’t there yet doesn’t count').toContain(ONLY_THEY)
  const above = (await give(bea, 'admin', [{level: CREATOR}])).asked
  expect(above).toContain(NOT_YOU)
  expect(above).not.toContain(ONLY_THEY)
})

it('warns when nobody could give your own role back, also if the new one has the same rights', async () => {
  expect((await give(me, 'moderator', [])).asked).toContain(NOBODY)
  expect((await give(me, 'moderator', [{level: 50}])).asked, 'a moderator can’t make admins').toContain(NOBODY)
  expect((await give({...me, level: 50}, 'member', [{level: 75}], {own: 50, needed: 100})).asked, 'who may not change roles can’t').toContain(NOBODY)
  expect((await give(me, 'member', [{level: 100}])).asked).toContain(NOT_YOU)
  expect((await give(me, 'member', [{level: 100}])).asked).not.toContain(NOBODY)
})

it.each([[false, 'You’ll need a new invitation to come back.'], [true, 'It’s open to all, so you can come back.'], [null, 'To come back you may need a new invitation.']])('says how one could come back, where it’s known whether a room is open to all (%s)', async (isOpen, words) => {
  const chat = standIn({people: {inRoom: async () => []}, roomSettings: {isOpenToAll: () => isOpen, powers: async () => () => []}})
  expect((await answering('Cancel', () => leave({room: {id: '!r:x', name: 'Lake', direct: false} as RoomSummary, chat}))).question).toContain(`${words} You may not`)
})

it('asks again with what’s true by then if somebody else changed the roles meanwhile', async () => {
  let level = 0
  const set = vi.fn(async () => {})
  const chat = standIn({
    people: {inRoom: async () => [me, {...bea, level}]},
    roomSettings: {setRole: set, allowed: async () => ({canTakeBack: () => true}), powers: async () => who => ((typeof who === 'string' ? 50 : who.level) >= 50 ? MODERATOR : [])},
  })
  const making = setRole(bea, 'moderator', {chat, room: {id: '!r:x', name: 'Lake'} as RoomSummary} as Place<'person'>)
  await vi.waitFor(() => expect(asked()).toContain('They can then remove people'))
  level = 50
  await answer('Make moderator')
  expect(set).not.toHaveBeenCalled()
  await vi.waitFor(() => expect(asked()).toMatch(/This has changed since you were asked.*\n.*allows the same/))
  await answer('Make moderator')
  await making
  expect(set).toHaveBeenCalledExactlyOnceWith('!r:x', {...bea, level: 50}, 'moderator')
})

it('does nothing after a No', async () => {
  expect((await give(bea, 'moderator', [], {words: 'Cancel'})).set).not.toHaveBeenCalled()
  expect((await give(bea, 'moderator', [])).set).toHaveBeenCalledExactlyOnceWith('!r:x', bea, 'moderator')
})

it.each([['ban', 'ban'], ['unban', 'unban'], ['remove', 'remove']] as const)('asks before it does “%s”, and says whom by their id', async (action, does) => {
  const act = vi.fn(async () => {})
  const {run} = resolveFacetRuntimeSync([rolesFeature, peopleFeature]).read(actionsFacet).find((each): each is PersonAction => each.id === action)!
  const place = {chat: standIn({people: {[does]: act}}), room: {id: '!r:x', name: 'Lake'} as RoomSummary} as Place<'person'>
  expect((await answering('Cancel', () => run({...place, person: bea}))).question).toMatch(/^.* Bea .*\n@bea:x\n/)
  expect(act).not.toHaveBeenCalled()
  await answering({ban: 'Ban', unban: 'Lift the ban', remove: 'Remove'}[action], () => run({...place, person: bea}))
  expect(act).toHaveBeenCalledExactlyOnceWith('!r:x', '@bea:x')
})

it('warns the last admin of a group before they leave the others without one', async () => {
  const asked = async (others: Partial<RoomPerson>[], {mine = 100, direct = false, inRoom = null as (() => Promise<never>) | null} = {}) => {
    const people = [{...me, level: mine}, ...others.map(other => ({...bea, ...other}))]
    const chat = standIn({people: {inRoom: inRoom ?? (async () => people)}, roomSettings: {isOpenToAll: () => false, powers: async () => who => (typeof who === 'object' && who.level >= 100 ? ADMIN : [])}})
    const {question} = await answering('Cancel', () => leave({room: {id: '!r:x', name: 'Lake', direct} as RoomSummary, chat}))
    expect(question).toContain(direct ? 'Remove the chat “Lake”?' : 'Leave “Lake”?')
    return question.includes('make someone else an admin first')
  }
  expect(await asked([{level: 50}])).toBe(true)
  expect(await asked([{level: 50}, {level: 100, invited: true}]), 'who isn’t there yet may never come').toBe(true)
  expect(await asked([{level: 50}, {level: 100}])).toBe(false)
  expect(await asked([{level: 50}], {mine: 50}), 'who wasn’t one').toBe(false)
  expect(await asked([])).toBe(false)
  expect(await asked([{level: 50}], {direct: true})).toBe(false)
  expect(await asked([], {inRoom: () => Promise.reject(new Error('offline'))}), 'one can always leave').toBe(false)
})

// Roles and banning: what's offered to whom, and that it holds for the other person. What achat asks and warns of is in src/features/roles.test.ts.
import {expect, it} from 'vitest'
import {people, soon} from './achat.ts'
import {encryption} from './shared.ts'

/** A room of this version, where Alice has made Bob nothing yet. */
const workshop = async (room_version: string) => {
  const {alice, bob, open} = await people()
  const [me, him] = [alice.getUserId()!, bob.getUserId()!]
  const {room_id: room} = await alice.createRoom({name: 'Workshop', invite: [him], initial_state: [encryption], room_version})
  await bob.joinRoom(room)
  const {chat, untilItHas} = await open()
  await untilItHas(room)
  const {people: there, roomSettings} = chat
  const levelOf = async (id: string) => ((await alice.getStateEvent(room, 'm.room.power_levels', '')) as {users?: Record<string, number>}).users?.[id] ?? 0
  const find = async (id: string) => (await Promise.all([there.inRoom(room), there.banned(room)])).flat().find(person => person.id === id)!
  /** What's offered to do about somebody. */
  const offered = async (id: string) => {
    const [person, allowed] = [await find(id), await roomSettings.allowed(room)]
    return {role: person.role, roles: allowed.roles(person), remove: allowed.remove(person), ban: allowed.ban(person), unban: allowed.unban(person)}
  }
  const setRole = async (id: string, role: 'admin' | 'moderator' | 'member') => roomSettings.setRole(room, await find(id), role)
  await soon(async () => expect(await find(him)).toMatchObject({invited: false}))
  return {alice, bob, me, him, room, chat, levelOf, find, offered, setRole}
}

it('gives a role and takes it away, and whoever made a new room stays above its admins', async () => {
  const {me, him, room, chat, levelOf, offered, setRole} = await workshop('12')
  const [all, none] = [{remove: true, ban: true, unban: false}, {remove: false, ban: false, unban: false}]
  expect(await offered(him)).toEqual({role: null, roles: ['admin', 'moderator'], ...all})
  await setRole(him, 'moderator')
  expect(await levelOf(him)).toBe(50)
  expect(await offered(him), 'once that’s done').toEqual({role: 'moderator', roles: ['admin', 'member'], ...all})
  await setRole(him, 'member')
  expect(await levelOf(him)).toBe(0)

  expect((await chat.roomSettings.allowed(room)).canTakeBack('admin')).toBe(true)
  await setRole(him, 'admin')
  expect(await offered(him)).toEqual({role: 'admin', roles: ['moderator', 'member'], ...all})
  await setRole(him, 'moderator')
  expect(await levelOf(him)).toBe(50)
  expect(await offered(me), 'she can’t stop being that').toEqual({role: 'admin', roles: [], ...none})
})

it('keeps somebody who is banned out until the ban is lifted', async () => {
  const {alice, bob, him, room, chat, find, offered} = await workshop('12')
  await chat.people.ban(room, him)
  await soon(async () => expect(await find(him)).toMatchObject({banned: true}))
  expect(await offered(him)).toEqual({role: null, roles: [], remove: false, ban: false, unban: true})
  await soon(() => expect(bob.getRoom(room)!.getMyMembership()).toBe('ban'))
  await expect(alice.invite(room, him)).rejects.toThrow()
  await expect(chat.people.invite(room, him)).rejects.toThrow('is banned here. Allow them back first.')

  await chat.people.unban(room, him)
  await soon(async () => expect(await find(him)).toBeUndefined())
  await chat.people.invite(room, him)
  await bob.joinRoom(room)
  await soon(async () => expect(await find(him)).toMatchObject({invited: false, banned: false}))
})

it('offers nothing about another admin where whoever made the room is one like any other, nor anything to who gave up their role', async () => {
  const {me, him, room, chat, levelOf, offered, setRole} = await workshop('11')
  const none = {remove: false, ban: false, unban: false}
  expect((await chat.roomSettings.allowed(room)).canTakeBack('admin')).toBe(false)
  await setRole(him, 'admin')
  expect(await offered(him)).toEqual({role: 'admin', roles: [], ...none})
  expect(await offered(me)).toEqual({role: 'admin', roles: ['moderator', 'member'], ...none})
  await setRole(me, 'member')
  expect(await levelOf(me)).toBe(0)
  expect(await offered(me)).toEqual({role: null, roles: [], ...none})
  expect(await offered(him)).toEqual({role: 'admin', roles: [], ...none})
})

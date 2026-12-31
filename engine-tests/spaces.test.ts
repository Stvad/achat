// Spaces: making one, putting rooms in, inviting somebody, and being invited. What the screens say is in src/features/spaces.
import {expect, it} from 'vitest'
import {people, soon} from './achat.ts'
import {refusal} from './network.ts'

it('makes a space, puts a room in and takes it out again, and somebody else can be invited to it', async () => {
  const {alice, bob, roomId, open} = await people()
  const him = bob.getUserId()!
  const {chat, untilItHas} = await open()
  const {spaces} = chat
  await untilItHas(roomId)
  const id = await spaces.create({name: 'Village', people: []})
  const village = () => spaces.list().find(space => space.id === id)
  await soon(() => expect(village()).toMatchObject({name: 'Village', roomIds: new Set()}))
  expect(chat.room(id), 'nobody writes there').toBeNull()
  expect(await spaces.roomsIn(id)).toEqual([])
  expect(await spaces.allowed(id)).toEqual({rooms: true, invite: true, change: true})
  await spaces.add(id, roomId)
  await soon(() => expect(village()!.roomIds).toEqual(new Set([roomId])))
  expect(await spaces.roomsIn(id)).toMatchObject([{id: roomId, name: 'Secret plans', access: 'joined', space: false}])
  await chat.roomSettings.rename(id, 'The village')
  await soon(() => expect(village()!.name).toBe('The village'))

  await chat.people.invite(id, him)
  await soon(() => expect(bob.getRoom(id)).toMatchObject({name: 'The village'}))
  expect(bob.getRoom(id)!.getMyMembership()).toBe('invite')
  await bob.joinRoom(id)
  expect((await bob.getRoomHierarchy(id)).rooms[0]!.children_state.map(({state_key}) => state_key)).toEqual([roomId])

  await spaces.remove(id, roomId)
  expect(await spaces.roomsIn(id)).toEqual([])
  await soon(() => expect(village()!.roomIds).toEqual(new Set()))
  expect((await alice.getJoinedRooms()).joined_rooms, 'the room stays as it is').toContain(roomId)
})

it('shows an invitation to a space, joins its rooms but doesn’t change them without the rights, and leaves it without leaving those', async () => {
  const {alice, bob, open, phone} = await people()
  const [me, him] = [alice.getUserId()!, bob.getUserId()!]
  const {room_id: club} = await bob.createRoom({name: 'Club', creation_content: {type: 'm.space'}, invite: [me]})
  const {room_id: talk} = await bob.createRoom({name: 'Open talk', preset: 'public_chat' as never})
  await bob.sendStateEvent(club, 'm.space.child' as never, {via: ['localhost']} as never, talk)
  const {chat, untilItHas} = await open()
  const {spaces, joining} = chat

  await soon(() => expect(spaces.invitations()).toEqual([{id: club, name: 'Club'}]))
  await soon(async () => expect(await joining.invitation(club)).toMatchObject({from: {id: him}, known: true}))
  expect(await joining.join({address: club, via: []})).toBe(club)
  await soon(() => expect([spaces.invitations(), spaces.list().map(({name}) => name)]).toEqual([[], ['Club']]))
  const [room] = await spaces.roomsIn(club)
  expect(room).toMatchObject({id: talk, name: 'Open talk', access: 'open', people: 1, via: ['localhost']})
  expect(await spaces.allowed(club)).toEqual({rooms: false, invite: expect.any(Boolean), change: false})
  await joining.join({address: talk, via: [...room!.via]})
  await untilItHas(talk)
  expect(await spaces.roomsIn(club)).toMatchObject([{id: talk, access: 'joined'}])

  phone.network.between = async (request, send) => (request.url.includes('/hierarchy') ? refusal(403, 'M_FORBIDDEN', {error: 'Not today'}) : send(request))
  await expect(spaces.roomsIn(club)).rejects.toThrow('Not today')
  expect(await chat.people.inRoom(club), 'the rest of it is there all the same').toHaveLength(2)
  phone.network.between = null
  expect(await spaces.roomsIn(club)).toHaveLength(1)

  await joining.leave(club)
  await soon(() => expect(bob.getRoom(club)!.getMember(me)!.membership).toBe('leave'))
  await soon(() => expect(spaces.list()).toEqual([]))
  expect(bob.getRoom(talk)!.getMember(me)!.membership).toBe('join')
})

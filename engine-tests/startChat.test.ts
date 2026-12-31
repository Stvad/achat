// Starting, joining, declining and leaving conversations, and a room's details. What the screens say is in src/features/startChat.test.tsx, people.test.tsx,
// InviteQuestion.test.tsx and roles.test.ts.
import {expect, it} from 'vitest'
import {people, soon} from './achat.ts'
import {withSyncs} from './fromElsewhere.ts'

const setUp = async () => {
  const all = await people()
  const {alice, bob, homeserver} = all
  const [me, him] = [alice.getUserId()!, bob.getUserId()!]
  const ask = async (path: string) => (await fetch(`${homeserver}/_matrix/client/v3/${path}`, {headers: {Authorization: `Bearer ${bob.getAccessToken()}`}})).json()
  return {
    ...all, me, him,
    invite: async (name: string, more: object = {}) => (await bob.createRoom({name, invite: [me], ...more} as never)).room_id,
    /** As the server has it. */
    membership: async (id: string, who = me) => ((await ask(`rooms/${encodeURIComponent(id)}/state/m.room.member/${encodeURIComponent(who)}`)) as {membership: string}).membership,
    invitedTo: () => bob.getRooms().filter(room => room.getMyMembership() === 'invite').map(({roomId}) => roomId),
    ask,
  }
}

it('says who sent an invitation, accepts it or declines it, and leaves no other room that it claims to replace', async () => {
  const {bob, me, him, roomId, invite, membership, open} = await setUp()
  const lake = await invite('Lake house', {topic: 'Who brings the boat?'})
  // A room can claim to replace any other, so what happens to this one must not happen to that one.
  const spam = await invite('Not for me', {creation_content: {predecessor: {room_id: roomId, event_id: '$made-up'}}})
  const {chat} = await open()
  await soon(() => expect(chat.room(lake)).toMatchObject({name: 'Lake house', topic: 'Who brings the boat?', invited: true}))
  await soon(async () => expect(await chat.joining.invitation(lake)).toMatchObject({from: {id: him}, known: true}))
  await chat.joining.join({address: lake, via: []})
  await soon(() => expect(chat.room(lake)!.invited).toBe(false))
  await soon(() => expect(bob.getRoom(lake)!.getJoinedMemberCount()).toBe(2))

  await soon(() => expect(chat.room(spam)?.invited).toBe(true))
  await chat.joining.leave(spam)
  await soon(() => expect(chat.room(spam)).toBeNull())
  expect(await membership(spam)).toBe('leave')
  expect(await membership(roomId)).toBe('join')

  // Where she has no rights, there's only leaving.
  const {remove, ban, change} = await chat.roomSettings.allowed(lake)
  const bobThere = (await chat.people.inRoom(lake)).find(({id}) => id === him)!
  expect([change, remove(bobThere), ban(bobThere)]).toEqual([false, false, false])
  await chat.joining.leave(lake)
  await soon(() => expect([bob.getRoom(lake)!.getMember(me)?.membership, chat.room(lake)]).toEqual(['leave', null]))
})

it('declines an invitation that’s gone already, without this device knowing, but leaves no other room for one that claimed to replace it', async () => {
  const {alice, bob, me, roomId, invite, membership, open, phone} = await setUp()
  const spam = await invite('Not for me', {creation_content: {predecessor: {room_id: roomId, event_id: '$made-up'}}})
  let achat = await open()
  await soon(() => expect(achat.chat.room(spam)?.invited).toBe(true))
  await achat.chat.joining.leave(spam)
  await soon(() => expect(achat.chat.room(spam)).toBeNull())
  // For the last one, the server first hears of the no here.
  const gone = [await invite('Declined on the laptop'), await invite('Withdrawn'), await invite('Never heard')] as const
  // Whoever invites can say something else the second time. The engine still goes by the first, which claims to replace another room.
  phone.network.between = withSyncs(({rooms = {}}) => rooms[spam]?.invite_state?.forEach(({type, content}) => { if (type === 'm.room.create') delete content?.predecessor }))
  await bob.invite(spam, me)
  await soon(() => expect([...gone, spam].map(id => achat.chat.room(id)?.invited)).toEqual([true, true, true, true]))
  // A device can miss that an invitation is gone, and then no sync says it again.
  phone.network.between = withSyncs(({rooms = {}}) => [...gone, spam].forEach(id => delete rooms[id]))
  await alice.leave(gone[0])
  await bob.kick(gone[1], me)
  await soon(async () => expect(await Promise.all([membership(gone[0]), membership(gone[1])])).toEqual(['leave', 'leave']))
  await Promise.all([...gone, spam].map(id => achat.chat.joining.leave(id)))
  await soon(() => expect(gone.map(id => achat.chat.room(id))).toEqual([null, null, null]))
  expect(await Promise.all([spam, roomId].map(id => membership(id)))).toEqual(['leave', 'join'])
  await achat.stop()
  achat = await open()
  await achat.untilItHas(roomId)
  await soon(() => expect(achat.chat.rooms().filter(({invited}) => invited).map(({name}) => name), 'the others stay away').toEqual(['Not for me']))
})

it('makes an encrypted chat with somebody, asks them back into it when they’ve left, and begins anew once she has removed it', async () => {
  const {alice, bob, him, membership, invitedTo, open, phone} = await setUp()
  const {chat, untilItHas} = await open()
  const direct = await chat.joining.direct(him)
  await untilItHas(direct)
  await soon(() => expect(invitedTo()).toEqual([direct]))
  await bob.joinRoom(direct)
  await soon(() => expect(alice.getRoom(direct)?.hasEncryptionStateEvent()).toBe(true))
  await soon(() => expect(alice.getAccountData('m.direct' as never)?.getContent<Record<string, string[]>>()[him]).toContain(direct))
  // Its title is exactly what the homeserver calls Bob. Notifications rely on that to not repeat his name (public/sw.js).
  const {displayname} = await bob.getProfileInfo(him)
  await soon(() => expect(chat.room(direct)).toMatchObject({name: displayname, direct: true, personId: him, encrypted: true}))

  // Her other device can hear it first. As long as achat hasn't, he'd be asked into a new chat.
  const heard = Promise.withResolvers<void>()
  phone.network.between = async (request, send) => {
    const answer = await send(request)
    if (request.url.includes('/sync?')) await heard.promise
    return answer
  }
  await bob.leave(direct)
  expect(await chat.joining.direct(him)).toBe(direct)
  await soon(() => expect(bob.getRoom(direct)!.getMyMembership()).toBe('invite'))
  heard.resolve()
  phone.network.between = null

  await bob.joinRoom(direct)
  await chat.joining.leave(direct)
  await soon(() => expect(chat.room(direct)).toBeNull())
  expect(await membership(direct)).toBe('leave')
  const next = await chat.joining.direct(him)
  expect(next).not.toBe(direct)
  await soon(() => expect(invitedTo()).toEqual([next]))
})

it('makes a group that’s encrypted from its first moment, changes what it’s called and about, and removes and invites people', async () => {
  const {alice, bob, him, open, phone} = await setUp()
  const {chat, untilItHas} = await open()
  let asked: {initial_state?: {type: string}[]} = {}
  phone.network.between = async (request, send) => {
    if (request.url.includes('/createRoom')) asked = await request.clone().json() as typeof asked
    return send(request)
  }
  const film = await chat.joining.group({name: 'Film night', people: [him], encrypted: true})
  phone.network.between = null
  expect(asked.initial_state?.map(({type}) => type)).toContain('m.room.encryption')
  await untilItHas(film)
  await soon(() => expect(bob.getRoom(film)?.name).toBe('Film night'))
  await bob.joinRoom(film)
  await soon(async () => expect((await chat.people.inRoom(film)).map(({id, role, invited}) => [id, role, invited])).toEqual([[alice.getUserId(), 'admin', false], [him, null, false]]))

  await chat.roomSettings.rename(film, 'Film club')
  await chat.roomSettings.setTopic(film, 'Thursdays')
  await soon(() => expect(chat.room(film)).toMatchObject({name: 'Film club', topic: 'Thursdays', direct: false}))
  await soon(() => expect(bob.getRoom(film)!.name).toBe('Film club'))
  await chat.marks.notify(film, 'mentions')
  await soon(() => expect(chat.room(film)!.notify).toBe('mentions'))
  await chat.people.remove(film, him)
  await soon(() => expect(bob.getRoom(film)!.getMyMembership()).toBe('leave'))
  await soon(async () => expect((await chat.people.inRoom(film)).map(({id}) => id)).toEqual([alice.getUserId()]))
  expect(await chat.roomSettings.newcomersReadHistory(film)).toBe(true)
  await chat.people.invite(film, him)
  await soon(() => expect(bob.getRoom(film)!.getMyMembership()).toBe('invite'))
})

it('knows the room that a link stands for, joins it, and says of a space that it’s one', async () => {
  const {alice, bob, ask, invite, open} = await setUp()
  const {chat} = await open()
  const hall = await invite('Open house', {invite: [], visibility: 'public', preset: 'public_chat', room_alias_name: `open-${alice.getUserIdLocalpart()}`})
  const [alias] = ((await ask(`rooms/${encodeURIComponent(hall)}/aliases`)) as {aliases: string[]}).aliases
  const linked = chat.joining.addressIn(`https://matrix.to/#/${encodeURIComponent(alias!)}`)
  expect(linked).toEqual({kind: 'room', address: alias, via: [], messageId: null})
  if (linked?.kind !== 'room') return
  expect(await chat.joining.look(linked)).toMatchObject({id: hall, name: 'Open house', people: 1, access: 'open', space: false, encrypted: false})
  expect(await chat.joining.join(linked)).toBe(hall)
  await soon(() => expect(bob.getRoom(hall)!.getJoinedMemberCount()).toBe(2))

  const {room_id: village} = await alice.createRoom({name: 'Village', creation_content: {type: 'm.space'}})
  await soon(() => expect(chat.spaces.list().map(({name}) => name)).toEqual(['Village']))
  expect(await chat.joining.look({kind: 'room', address: village, via: [], messageId: null})).toMatchObject({access: 'joined', space: true})
})

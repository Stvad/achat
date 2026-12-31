// Writing to somebody without making a chat too many, or going to a wrong one: when they've invited her, when it fails although the server has made the room, and
// when they left an old chat for a new one. What the screens say is in src/features/startChat.test.tsx.
import {expect, it} from 'vitest'
import {people, soon} from './achat.ts'
import {untilHeard} from './shared.ts'

/** The only other server that the test server looks for (scripts/homeserver.mjs), and there's none. It tries for some seconds. */
const NOBODY = '@nobody:nowhere.invalid'
const SILENT = 'nowhere.invalid doesn’t answer'
const HOUR_MS = 3_600_000

const setUp = async () => {
  const all = await people()
  const {alice, bob} = all
  const joined = async () => (await alice.getJoinedRooms()).joined_rooms
  const known = new Set(await joined())
  /** That she's in since. */
  const newRooms = async () => (await joined()).filter(id => !known.has(id))
  const invitedTo = () => bob.getRooms().filter(room => room.getMyMembership() === 'invite').map(({roomId}) => roomId)
  const isDirect = (roomId: string) => soon(() => expect(alice.getAccountData('m.direct' as never)?.getContent<Record<string, string[]>>()[bob.getUserId()!]).toContain(roomId))
  return {...all, him: bob.getUserId()!, newRooms, invitedTo, isDirect}
}

it('leads to the invitation of somebody who has invited her, also when she asks to verify them', async () => {
  const {alice, bob, him, open, newRooms} = await setUp()
  const {chat, unlock} = await open()
  await unlock()
  const {room_id: theirs} = await bob.createRoom({preset: 'trusted_private_chat' as never, is_direct: true, invite: [alice.getUserId()!]})
  await soon(() => expect(chat.room(theirs)).toMatchObject({invited: true, direct: true}))
  expect(await chat.joining.direct(him)).toBe(theirs)
  await soon(() => expect(chat.verifyPerson.canVerify()).toBe(true))
  await expect(chat.verifyPerson.start(him)).rejects.toThrow('They’ve invited you to a chat. Accept that first.')
  await chat.joining.leave(theirs)
  await soon(() => expect(chat.room(theirs)).toBeNull())
  expect(await newRooms()).toEqual([])
})

it('makes one room for somebody whose server doesn’t answer, however often she tries, and leaves it after a while, but none that’s in use', async () => {
  const {alice, open, phone, newRooms} = await setUp()
  let achat = await open()
  await achat.untilItHas((await alice.getJoinedRooms()).joined_rooms[0]!)
  const names = () => achat.chat.rooms().map(({name}) => name).toSorted()
  const refused = async (work: Promise<unknown>) => expect(work).rejects.toThrow(SILENT)
  await refused(achat.chat.joining.direct(NOBODY))
  const [chatId, ...others] = await newRooms()
  expect(others).toEqual([])
  await achat.untilItHas(chatId!)
  await refused(achat.chat.joining.direct(NOBODY))
  await achat.stop()
  achat = await open()
  await refused(achat.chat.joining.direct(NOBODY))
  expect(await newRooms(), 'also after a restart').toEqual([chatId])
  await soon(() => expect(names()).toEqual(['Secret plans']))

  await refused(achat.chat.joining.group({name: 'Film night', people: [NOBODY], encrypted: true}))
  const groupId = (await newRooms()).find(id => id !== chatId)!
  await soon(() => expect(names()).toEqual(['Secret plans']))
  await alice.sendEvent(groupId, 'm.room.message' as never, {msgtype: 'm.notice', body: 'Popcorn'} as never)
  await soon(() => expect(names(), 'something is written there').toEqual(['Film night', 'Secret plans']))

  await refused(achat.chat.joining.direct('@somebody:nowhere.invalid'))
  const openedId = (await newRooms()).find(id => id !== chatId && id !== groupId)!
  achat.chat.messages(openedId) // as its screen does
  await soon(() => expect(names(), 'she has opened it').toEqual(['Empty Room', 'Film night', 'Secret plans']))

  await achat.stop()
  phone.putClockOn(HOUR_MS)
  achat = await open()
  await soon(async () => {
    achat.chat.rooms()
    expect((await newRooms()).toSorted()).toEqual([groupId, openedId].toSorted())
  })
  await soon(() => expect(names()).toEqual(['Empty Room', 'Film night', 'Secret plans']))
})

it('goes on with the chat that’s there once they can be invited, and to the new one if they left that', async () => {
  const {alice, bob, him, open, phone, newRooms, invitedTo, isDirect} = await setUp()
  const {chat, untilItHas, untilBobKnowsIt} = await open()
  await untilBobKnowsIt()
  // The room gets made, but he can't be invited just then.
  let hasFailed = false
  phone.network.between = async (request, send) => {
    if (hasFailed || !request.url.includes('/createRoom')) return send(request)
    hasFailed = true
    const {method, url, headers} = request
    expect((await send(new Request(url, {method, headers, body: JSON.stringify({...await request.json() as object, invite: []})}))).ok).toBe(true)
    return new Response('{}', {status: 504})
  }
  await expect(chat.joining.direct(him)).rejects.toThrow('couldn’t be invited')
  const [old] = await newRooms()
  await untilItHas(old!) // or it would make another
  expect(await chat.joining.direct(him)).toBe(old)
  await soon(() => expect(invitedTo()).toEqual([old]))
  await bob.joinRoom(old!)
  await isDirect(old!)
  expect(await newRooms()).toEqual([old])

  const {room_id: newer} = await bob.createRoom({preset: 'trusted_private_chat' as never, is_direct: true, invite: [alice.getUserId()!]})
  await bob.leave(old!)
  await soon(() => expect(chat.room(newer)).toMatchObject({invited: true, direct: true}))
  // The engine's list says only after the next sync that it's a direct chat.
  const heard = Promise.withResolvers<void>()
  phone.network.between = async (request, send) => {
    const answer = await send(request)
    if (request.url.includes('/sync?')) await heard.promise
    return answer
  }
  await chat.joining.join({address: newer, via: []})
  await isDirect(newer)
  expect(await chat.joining.direct(him)).toBe(newer)
  heard.resolve()
  phone.network.between = null
  await untilHeard(alice, 'the new one', () => alice.getRoom(newer)?.getMyMembership() === 'join')
  await soon(() => expect(chat.room(newer)).toMatchObject({invited: false, direct: true}))
  expect(await chat.joining.direct(him)).toBe(newer)
  expect(bob.getRoom(old!)!.getMyMembership(), 'nobody asks him back').toBe('leave')
})

// Verifying other people by comparing emoji, and what achat does once somebody isn't who was verified any more. The words for that are in
// src/features/verifyPerson, src/app/Doubts.tsx and TrustSign.tsx.
import type {MatrixClient} from 'matrix-js-sdk'
import {VerificationPhase} from 'matrix-js-sdk/lib/crypto-api/index.js'
import {expect, it} from 'vitest'
import {type Achat, deviceOf, people, soon} from './achat.ts'
import {bothSayTheyMatch, DONE, emojiIn, nowOf, pause, requestsTo, seesEmojiOf, untilIt, untilTheySeeTheSame, verify} from './comparing.ts'
import {device, encryption, PASSWORD, until} from './shared.ts'

const aliceWithKeys = async () => {
  const all = await people()
  const achat = await all.open()
  await achat.unlock()
  const [aliceId, bobId] = [all.alice.getUserId()!, all.bob.getUserId()!]
  return {...all, achat, aliceId, bobId, trust: async ({chat}: Achat = achat) => (await chat.identities.look(bobId)).trust}
}
/** A chat of two that both know as that. */
const directChat = async (alice: MatrixClient, bob: MatrixClient) => {
  const {room_id: id} = await alice.createRoom({is_direct: true, invite: [bob.getUserId()!], initial_state: [encryption]})
  await bob.joinRoom(id)
  for (const [client, other] of [[alice, bob], [bob, alice]] as const) await client.setAccountData('m.direct' as never, {[other.getUserId()!]: [id]} as never)
  return id
}
/** Bob starts over with a new identity, as somebody does who has lost their recovery key. */
const startOver = (bob: MatrixClient, user: string) => bob.getCrypto()!.bootstrapCrossSigning({
  setupNewCrossSigning: true,
  authUploadDeviceSigningKeys: send => send({type: 'm.login.password', identifier: {type: 'm.id.user', user}, password: PASSWORD} as never) as never,
})
const timesIn = (client: MatrixClient, roomId: string, body: string) => client.getRoom(roomId)!.getLiveTimeline().getEvents().filter(event => event.getContent().body === body).length

it('verifies nobody without the account’s own keys', async () => {
  const {bob, open} = await people()
  const {verifyPerson} = (await open()).chat
  await soon(() => expect(verifyPerson.canVerify()).toBe(false))
  await expect(verifyPerson.start(bob.getUserId()!)).rejects.toThrow('doesn’t have your account’s keys')
  expect(bob.getRooms()).toHaveLength(1)
})

it('verifies each other in a chat of the two, once both have said that the emoji match', async () => {
  const {alice, bob, achat: {chat: {verifyPerson}}, aliceId, bobId, trust} = await aliceWithKeys()
  const asked = requestsTo(bob)
  await verifyPerson.start(bobId)
  await untilIt(verifyPerson, {step: 'waiting', asked: true})
  const invitation = await until('Bob to be invited', () => bob.getRooms().find(room => room.getMyMembership() === 'invite'))
  await bob.joinRoom(invitation.roomId)
  const request = await asked.nth(0)
  await request.accept()
  const his = await emojiIn(request)
  await seesEmojiOf(verifyPerson, his)
  await verifyPerson.match()
  await pause(300)
  expect([nowOf(verifyPerson), await trust()], 'one alone verifies nobody').toEqual([{step: 'matched', isSlow: false}, 'unverified'])
  await his.confirm()
  await untilIt(verifyPerson, DONE)
  expect(await trust()).toBe('verified')
  const trusts = (client: MatrixClient, id: string) => soon(async () => expect((await client.getCrypto()!.getUserVerificationStatus(id)).isCrossSigningVerified()).toBe(true))
  await Promise.all([trusts(bob, aliceId), trusts(alice, bobId)])
})

it('says that a chat is with somebody verified only while nobody else is in it, also after starting again', async () => {
  const {alice, bob, open, achat, bobId} = await aliceWithKeys()
  await verify(alice, bob)
  const id = await directChat(alice, bob)
  const isWithHim = ({chat}: Achat) => {
    chat.identities.watch(id)
    return (expected: boolean) => soon(() => expect([chat.room(id)?.personId, chat.identities.of(bobId)?.trust, chat.identities.isAloneWith(id, bobId)]).toEqual([bobId, 'verified', expected]))
  }
  await soon(async () => expect((await achat.chat.identities.look(bobId)).trust).toBe('verified'))
  const isIt = isWithHim(achat)
  await isIt(true)
  await alice.invite(id, '@somebody:localhost')
  await isIt(false)
  await alice.kick(id, '@somebody:localhost')
  await isIt(true)
  await achat.stop()
  await isWithHim(await open())(true)
})

it('points out a device that somebody verified hasn’t confirmed, for as long as they have it', async () => {
  const {alice, bob, friend, homeserver, roomId, achat: {chat: {identities}, untilItHas}, bobId, trust} = await aliceWithKeys()
  await verify(alice, bob)
  await untilItHas(roomId)
  await soon(async () => expect(await trust()).toBe('verified'))
  identities.watch(roomId)
  await soon(() => expect(identities.others(roomId)?.map(({id}) => id)).toEqual([bobId]))
  const doubts = async () => {
    await identities.look(bobId)
    return identities.doubts(roomId).map(({trust, unconfirmed}) => ({trust, unconfirmed}))
  }
  expect(await doubts()).toEqual([])
  const other = await device(homeserver, friend)
  await soon(async () => expect(await doubts()).toEqual([{trust: 'verified', unconfirmed: [other.getDeviceId()]}]))
  expect(identities.mayWrite(roomId)).toBe(true)
  await other.logout(true)
  await soon(async () => expect(await doubts()).toEqual([]))
})

it('sends nothing to somebody with a new identity until the person decides, also after starting again', async () => {
  const {alice, bob, friend, roomId, open, achat, bobId, trust} = await aliceWithKeys()
  await verify(alice, bob)
  await achat.untilItHas(roomId)
  await soon(async () => expect(await trust()).toBe('verified'))
  await startOver(bob, friend)
  // Asked past achat, which may not have looked again by then.
  await soon(async () => expect((await achat.engine.rpc.encryption.userSecurity({user_id: bobId})).verification_violation).toBe(true))
  const refusesIn = ({chat}: Achat) => expect(chat.sendText(roomId, {body: 'still here'})).rejects.toThrow('isn’t who you verified any more')
  await refusesIn(achat)
  await achat.stop()
  const again = await open()
  await again.untilItHas(roomId)
  await refusesIn(again)
  const {identities} = again.chat
  identities.watch(roomId)
  await soon(() => expect(identities.doubts(roomId).map(({person, trust}) => [person.id, trust])).toEqual([[bobId, 'changed']]))
  expect(identities.mayWrite(roomId)).toBe(false)
  await identities.acceptChange(bobId)
  expect([await trust(again), identities.mayWrite(roomId)]).toEqual(['unverified', true])
  await again.chat.sendText(roomId, {body: 'here I am'})
  await until('Bob to read it', () => timesIn(bob, roomId, 'here I am'))
  expect(timesIn(bob, roomId, 'still here')).toBe(0)
})

it('takes up the question of somebody with a new identity, and goes on warning of them when the emoji differ', async () => {
  const {alice, bob, friend, achat: {chat: {verifyPerson}}, aliceId, bobId, trust} = await aliceWithKeys()
  await verify(alice, bob)
  const id = await directChat(alice, bob)
  await soon(async () => expect(await trust()).toBe('verified'))
  await startOver(bob, friend)
  await soon(async () => expect(await trust()).toBe('changed'))
  const request = await bob.getCrypto()!.requestVerificationDM(aliceId, id)
  await soon(() => expect(verifyPerson.asked()?.personId).toBe(bobId))
  await verifyPerson.start(bobId)
  await soon(() => expect(request.otherPartySupportsMethod('m.sas.v1')).toBe(true))
  void request.startVerification('m.sas.v1')
  const his = await emojiIn(request)
  await seesEmojiOf(verifyPerson, his)
  his.mismatch()
  await untilIt(verifyPerson, {step: 'ended', why: 'different'})
  expect(await trust()).toBe('changed')
})

/** Both have achat, and a chat of the two. Bob has his other app, too. */
const bothWithAchat = async () => {
  const all = await aliceWithKeys()
  const {alice, bob, friend, friendsRecoveryKey, achat: hers, aliceId, bobId} = all
  const {phone: his, open} = deviceOf(friend)
  const theirs = await open()
  await theirs.recovery.unlockWithRecoveryKey(theirs.me, friendsRecoveryKey)
  const id = await directChat(alice, bob)
  await Promise.all(([[hers, bobId], [theirs, aliceId]] as const).map(([{chat}, other]) => soon(() => expect([chat.room(id)?.personId, chat.verifyPerson.canVerify()]).toEqual([other, true]))))
  return {...all, his, here: hers.chat.verifyPerson, there: theirs.chat.verifyPerson}
}

it('can ask again after a No, which their other app doesn’t hear of by itself and would call off the next question', async () => {
  const {bob, aliceId, bobId, here, there} = await bothWithAchat()
  const other = requestsTo(bob)
  const ask = async () => {
    await here.start(bobId)
    await soon(() => expect(there.asked()?.personId).toBe(aliceId))
  }
  await ask()
  await other.nth(0)
  there.decline()
  await untilIt(here, {step: 'ended', why: 'declined'})
  await ask()
  await other.nth(1)
  await pause(300)
  expect(nowOf(here)).toEqual({step: 'waiting', asked: true})
  await there.start(aliceId)
  await untilTheySeeTheSame(here, there)
})

it('tells two who ask each other at the same moment, and lets them compare when one tries again', async () => {
  const {alice, bob, phone, his, aliceId, bobId, here, there} = await bothWithAchat()
  // Their other apps hear the requests too, and call off the next one while they take one of these for open.
  const others = [requestsTo(alice), requestsTo(bob)]
  const hearAgain = Promise.withResolvers<void>()
  for (const {network} of [phone, his]) {
    network.between = async (request, send) => {
      const answer = await send(request)
      if (/\/sync\b/.test(request.url)) await hearAgain.promise
      return answer
    }
  }
  await Promise.all([here.start(bobId), there.start(aliceId)])
  await Promise.all(others.map(({nth}) => nth(0))) // or one that's called off meanwhile stays open there for good
  hearAgain.resolve()
  await Promise.all([here, there].map(side => untilIt(side, {step: 'ended', why: 'declined'})))
  await soon(() => expect(others.flatMap(({all}) => all.map(({phase}) => phase))).toEqual([VerificationPhase.Cancelled, VerificationPhase.Cancelled]))
  await here.start(bobId)
  await soon(() => expect(there.asked()?.personId).toBe(aliceId))
  await there.start(aliceId)
  await untilTheySeeTheSame(here, there)
  // Her confirmation is slow to go out, and his is there first. In the chat, nothing tells it from what ends the comparison.
  const order: string[] = []
  phone.network.between = async (request, send) => {
    if (!/\/send\/m\.room\.encrypted\//.test(request.url)) return send(request)
    order.push('begins')
    if (order.length === 1) await pause(1000)
    const answer = await send(request)
    order.push('is there')
    return answer
  }
  await bothSayTheyMatch(here, there)
  expect(order.slice(0, 3)).toEqual(['begins', 'is there', 'begins'])
})

/** Something is on its way to a room at the very moment that Bob starts over. achat can't know it yet, so only the engine can stop it. */
const sentWhileHeStartsOver = async (body: string) => {
  const all = await aliceWithKeys()
  const {alice, bob, friend, phone, achat, newRoom, trust} = all
  await verify(alice, bob)
  await soon(async () => expect(await trust()).toBe('verified'))
  const {id: room} = await newRoom('Lake house')
  await achat.untilItHas(room)
  await achat.chat.sendText(room, {body: 'to the Bob I know'})
  await until('Bob to read it', () => timesIn(bob, room, 'to the Bob I know'))
  const [asked, answer] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()]
  let sent = 0
  phone.network.between = async (request, send) => {
    if (/\/send\/m\.room\.encrypted\//.test(request.url)) sent++
    if (/\/keys\/query/.test(request.url)) {
      asked.resolve()
      await answer.promise
    }
    return send(request)
  }
  await startOver(bob, friend)
  await asked.promise
  await achat.chat.sendText(room, {body})
  const statusIn = ({chat}: Achat) => chat.messages(room).find(message => message.body === body)?.status
  await soon(() => expect(statusIn(achat)).toBe('sending'))
  answer.resolve()
  await soon(() => expect(statusIn(achat)).toBe('waiting'))
  return {...all, room, statusIn, sent: () => sent}
}

it('holds back what was on its way when somebody’s identity changed, also after starting again, and sends it once the person decides', async () => {
  const {bob, bobId, open, achat, room, statusIn, sent} = await sentWhileHeStartsOver('to whom?')
  await achat.stop()
  const again = await open()
  await again.untilItHas(room)
  again.chat.identities.watch(room)
  await soon(() => expect([statusIn(again), again.chat.identities.mayWrite(room)]).toEqual(['waiting', false]))
  expect(sent()).toBe(0)
  await again.chat.identities.acceptChange(bobId)
  await until('Bob to read it', () => timesIn(bob, room, 'to whom?'))
  await soon(() => expect(statusIn(again)).toBe('sent'))
  await again.chat.sendText(room, {body: 'good'})
  await until('the next one', () => timesIn(bob, room, 'good'))
  expect(timesIn(bob, room, 'to whom?')).toBe(1)
})

it('tells why something was held back in a room that was closed meanwhile, and asks about them in the new one, too', async () => {
  const {alice, bob, bobId, achat: {chat, untilItHas}, room, newRoom, sent} = await sentWhileHeStartsOver('see you at the pier')
  const {id: next} = await newRoom('Pier')
  await alice.sendStateEvent(room, 'm.room.tombstone' as never, {body: 'This room has been replaced', replacement_room: next} as never, '')
  await soon(() => expect(chat.outbox.failed(room).map(({body, notSentBecause}) => [body, notSentBecause])).toEqual([['see you at the pier', 'Someone here has a new identity since you verified them']]))
  await chat.outbox.drop(chat.outbox.failed(room)[0]!)
  await untilItHas(next)
  chat.identities.watch(next)
  await soon(() => expect(chat.identities.mayWrite(next)).toBe(false))
  await expect(chat.sendText(next, {body: 'see you at the pier'})).rejects.toThrow('isn’t who you verified any more')
  expect(sent()).toBe(0)
  await chat.identities.acceptChange(bobId)
  await chat.sendText(next, {body: 'see you at the pier'})
  await until('Bob to read it', () => timesIn(bob, next, 'see you at the pier'))
  expect([timesIn(bob, room, 'see you at the pier'), chat.outbox.failed(room)]).toEqual([0, []])
})

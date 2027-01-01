// The same as in startedTwice.test.ts right after achat was opened, or when somebody has left the chat meanwhile.
import {expect, it} from 'vitest'
import {soon} from './achat.ts'
import {setUp} from './halfStarted.ts'

it('leads to the chat it has made, also after a restart, though it couldn’t be listed as one with him', async () => {
  const {him, open, phone, newRooms, failOnce} = await setUp()
  let achat = await open()
  await achat.untilBobKnowsIt()
  failOnce('the connection went right after that')
  const begun = await achat.chat.joining.direct(him)
  achat.cutOff()
  phone.network.setOnline(true)
  achat = await open()
  expect(await achat.chat.joining.direct(him)).toBe(begun)
  await soon(() => expect(achat.chat.room(begun)).toMatchObject({direct: true, personId: him}))
  expect(await newRooms()).toEqual([begun])
})

it('makes a new chat if she has left the one that was begun, which this device hasn’t heard', async () => {
  const {alice, him, open, newRooms, failOnce, deafen} = await setUp()
  const {chat, untilBobKnowsIt} = await open()
  await untilBobKnowsIt()
  const hearAgain = deafen()
  failOnce('the answer got lost')
  await expect(chat.joining.direct(him)).rejects.toThrow()
  const [begun] = await newRooms()
  await alice.leave(begun!)
  const another = await chat.joining.direct(him)
  hearAgain()
  expect(another).not.toBe(begun)
  expect(await newRooms()).toEqual([another])
})

it.each(['he', 'she, on another device,'])('leads right after a start to the chat that %s began while achat was closed', async who => {
  const {alice, bob, him, open, newRooms, deafen} = await setUp()
  let achat = await open()
  await achat.untilBobKnowsIt()
  await achat.stop()
  const [maker, other] = who === 'he' ? [bob, alice] : [alice, bob]
  const {room_id: begun} = await maker.createRoom({preset: 'trusted_private_chat' as never, is_direct: true, invite: [other.getUserId()!]})
  if (who !== 'he') {
    await alice.setAccountData('m.direct' as never, {[him]: [begun]} as never)
    await bob.joinRoom(begun)
  }
  const hearAgain = deafen()
  achat = await open()
  const starting = achat.chat.joining.direct(him)
  await achat.chat.people.known() // so that what was asked before has had its answers
  hearAgain()
  expect(await starting).toBe(begun)
  expect(await newRooms()).toEqual(who === 'he' ? [] : [begun])
})

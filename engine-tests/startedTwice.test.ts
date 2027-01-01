// Starting a chat again right after it seemed to fail: whatever got lost on the way, one person gets one chat.
import {describe, expect, it} from 'vitest'
import {soon} from './achat.ts'
import {setUp} from './halfStarted.ts'
import {untilHeard} from './shared.ts'

describe.each(['the answer got lost', 'he couldn’t be invited'] as const)('when %s', how => {
  it.each(['a chat', 'a group'] as const)('goes on with %s at once, before the list has it', async what => {
    const {alice, bob, him, open, newRooms, invitations, failOnce, deafen} = await setUp()
    const {chat, untilBobKnowsIt, untilItHas} = await open()
    await untilBobKnowsIt()
    const start = () => (what === 'a chat' ? chat.joining.direct(him) : chat.joining.group({name: 'Film night', people: [him], encrypted: true}))
    const hearAgain = deafen()
    failOnce(how)
    await expect(start()).rejects.toThrow()
    const [begun, ...others] = await newRooms()
    expect(others).toEqual([])
    expect(chat.room(begun!)).toBeNull()
    expect(await start()).toBe(begun)
    await chat.sendText(begun!, {body: 'Hello after all'})
    hearAgain()
    await untilItHas(begun!)
    if (what === 'a chat') {
      await soon(() => expect(chat.room(begun!)).toMatchObject({direct: true, personId: him}))
      expect(await start(), 'also once more').toBe(begun)
    }
    await soon(() => expect(invitations()).toEqual([begun]))
    expect(await newRooms()).toEqual([begun])
    await bob.joinRoom(begun!)
    await untilHeard(bob, 'what she wrote', () => bob.getRoom(begun!)!.getLiveTimeline().getEvents().some(event => event.getWireType() === 'm.room.encrypted' && event.getContent().body === 'Hello after all'))
    const joins = (await alice.createMessagesRequest(begun!, null, 50, 'b' as never)).chunk.filter(event => event.type === 'm.room.member' && (event as {state_key?: string}).state_key === alice.getUserId())
    expect(joins, 'nobody sees that she tried twice').toHaveLength(1)
  })
})

it('goes on with a chat in which he has already answered, though she never heard that it was made', async () => {
  const {bob, him, open, newRooms, invitations, failOnce} = await setUp()
  const {chat, untilBobKnowsIt} = await open()
  await untilBobKnowsIt()
  failOnce('the answer got lost')
  await expect(chat.joining.direct(him)).rejects.toThrow()
  const [begun] = await newRooms()
  await soon(() => expect(invitations()).toEqual([begun]))
  await bob.joinRoom(begun!)
  const {event_id: answer} = await bob.sendTextMessage(begun!, 'Hello')
  await soon(() => expect(chat.room(begun!)?.lastEventId).toBe(answer))
  expect(await chat.joining.direct(him)).toBe(begun)
  await soon(() => expect(chat.room(begun!)).toMatchObject({direct: true, personId: him}))
  expect(await newRooms()).toEqual([begun])
})

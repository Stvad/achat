// An admin lets everyone in a conversation offer extensions there, and takes that back. The switch and its question are in src/features/extensions/extensions.test.tsx.
import type {StateEvents} from 'matrix-js-sdk'
import {expect, it, onTestFinished} from 'vitest'
import {people, soon} from './achat.ts'

const TYPE = 'dev.achat.room.extension'

it('lets someone without a role, and only for that, until it’s taken back, and only an admin decides it', async () => {
  const {alice, bob, open, newRoom} = await people()
  const {id: club} = await newRoom('Garden club')
  const {room_id: his} = await bob.createRoom({name: 'Elsewhere', invite: [alice.getUserId()!]})
  await alice.joinRoom(his)
  const rules = () => alice.getStateEvent(club, 'm.room.power_levels', '')
  const offer = (id: string) => bob.sendStateEvent(club, TYPE as keyof StateEvents, {} as never, id)
  const refused = expect.objectContaining({errcode: 'M_FORBIDDEN'})
  const before = await rules()
  await expect(offer('a')).rejects.toEqual(refused)

  const {chat: {roomExtensions}, untilItHas} = await open()
  await Promise.all([untilItHas(club), untilItHas(his)])
  await soon(async () => expect(await roomExtensions.forEveryone(club)).toEqual({isOn: false, mayDecide: true}))
  await soon(async () => expect((await roomExtensions.whoMayChange(his)).map(({id}) => id), 'or nobody would be anything there yet').toEqual([bob.getUserId()]))
  expect(await roomExtensions.forEveryone(his)).toEqual({isOn: false, mayDecide: false})
  await roomExtensions.setForEveryone(club, true)
  expect(await rules(), 'nothing else changes').toEqual({...before, events: {...before.events, [TYPE]: 0}})
  await offer('a')
  await soon(async () => expect(await roomExtensions.forEveryone(club)).toEqual({isOn: true, mayDecide: true}))

  await roomExtensions.setForEveryone(club, false)
  expect((await rules()).events[TYPE]).toBe(50)
  await expect(offer('b')).rejects.toEqual(refused)
  await expect(roomExtensions.setForEveryone(his, true)).rejects.toThrow()
})

it('says when to ask again: right after a room is there the engine doesn’t have its roles yet, and later another admin can change what everyone may do', async () => {
  const {alice, open, newRoom} = await people()
  const {id: club} = await newRoom('Garden club')
  const {chat, untilItHas} = await open()
  /** As the page does it: only when something has changed. */
  let shown: unknown
  const ask = async () => { shown = [await chat.roomExtensions.forEveryone(club), await chat.roomExtensions.mayChange(club)] }
  onTestFinished(chat.subscribe(() => void ask().catch(() => {})))
  await untilItHas(club)
  await soon(() => expect(shown).toEqual([{isOn: false, mayDecide: true}, true]))
  const rules = await alice.getStateEvent(club, 'm.room.power_levels', '')
  await alice.sendStateEvent(club, 'm.room.power_levels' as keyof StateEvents, {...rules, events: {...rules.events, [TYPE]: 0}} as never)
  await soon(() => expect(shown).toEqual([{isOn: true, mayDecide: true}, true]))
})

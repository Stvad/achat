import {expect, it} from 'vitest'
import type {RoomPerson} from './api'
import type {ChatCore} from './core'
import {createRoomSettings} from './roomSettings'

it('offers removing only people with less say than you', async () => {
  const permissions = async () => ({can_kick: true, own_power_level: 50})
  const {remove} = await createRoomSettings({engine: {rpc: {members: {permissions}}}} as unknown as ChatCore).allowed('!r:x')
  const person = (level: number, me = false) => remove({level, me} as RoomPerson)
  expect([person(0), person(50), person(100), person(0, true)]).toEqual([true, false, false, false])
})

it('knows who may mention everyone, by the rules of the room', async () => {
  const may = (own: number, needed: number) => createRoomSettings({engine: {rpc: {
    members: {permissions: async () => ({own_power_level: own}), powerLevels: async () => ({notifications_room: needed})},
  }}} as unknown as ChatCore).mayMentionEveryone('!r:x')
  expect([await may(0, 50), await may(50, 50), await may(0, 0)]).toEqual([false, true, true])
})

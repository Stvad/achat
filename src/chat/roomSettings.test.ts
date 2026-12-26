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

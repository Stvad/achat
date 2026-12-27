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
  const levels: Record<string, number> = {'@me:x': 50, '@bea:x': 0}
  const may = (needed: number, id?: string) => createRoomSettings({userId: '@me:x', engine: {rpc: {
    members: {member: async ({user_id}: {user_id: string}) => (user_id in levels ? {power_level: levels[user_id]} : null), powerLevels: async () => ({notifications_room: needed, users_default: 10})},
  }}} as unknown as ChatCore).mayMentionEveryone('!r:x', id)
  expect([await may(50), await may(51), await may(50, '@bea:x'), await may(0, '@bea:x')]).toEqual([true, false, false, true])
  expect([await may(10, '@gone:x'), await may(11, '@gone:x')], 'who isn’t known has the usual rights').toEqual([true, false])
})

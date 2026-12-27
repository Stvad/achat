import {expect, it} from 'vitest'
import type {RoomSummary} from '@/chat/api'
import {standIn} from '@/chat/chat.testing'
import {unreadElsewhere} from './unreadElsewhere'

const say = (here: string, unread: Record<string, number>) =>
  unreadElsewhere(here, standIn({rooms: () => Object.entries(unread).map(([id, unread]) => ({id, unread}) as RoomSummary)}))

it('counts what waits in other chats, and not in this one', () => {
  expect(say('b', {a: 2, b: 5, c: 1})).toEqual({text: '3', label: '3 unread in other chats'})
})

it('says nothing when all of them are read', () => {
  expect(say('b', {a: 0, b: 5})).toBeNull()
})

it('stays short, and tells a screen reader the number', () => {
  expect(say('b', {a: 60, c: 60})).toEqual({text: '99+', label: '120 unread in other chats'})
})

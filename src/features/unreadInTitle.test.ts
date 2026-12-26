import {expect, it} from 'vitest'
import type {RoomSummary} from '@/chat/api'
import {showUnreadInTitle} from './unreadInTitle'

it('says how much is unread, and nothing once it’s read or someone signed out', () => {
  document.title = 'achat'
  let rooms: number[] = []
  let changed = () => {}
  const now = (...unread: number[]) => {
    rooms = unread
    changed()
    return document.title
  }
  const end = showUnreadInTitle({rooms: () => rooms.map(unread => ({unread}) as RoomSummary), subscribe: listener => {
    changed = listener
    return () => { changed = () => {} }
  }})
  expect(document.title).toBe('achat')
  expect(now(2, 0, 1)).toBe('(3) achat')
  expect(now(1)).toBe('(1) achat')
  expect(now(0, 0)).toBe('achat')
  now(4)
  end()
  expect(document.title).toBe('achat')
  expect(now(5)).toBe('achat')
})

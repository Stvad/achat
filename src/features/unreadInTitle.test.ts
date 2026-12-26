import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import type {RoomSummary} from '@/chat/api'
import {showUnreadInTitle} from './unreadInTitle'

beforeEach(() => {
  vi.useFakeTimers()
  document.title = 'achat'
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

const start = (...atFirst: number[]) => {
  let rooms = atFirst
  let changed = () => {}
  const end = showUnreadInTitle({rooms: () => rooms.map(unread => ({unread}) as RoomSummary), subscribe: listener => {
    changed = listener
    return () => { changed = () => {} }
  }})
  const now = (...unread: number[]) => {
    rooms = unread
    changed()
    return document.title
  }
  return {now, end}
}

it('says how much is unread, and nothing once it’s read', () => {
  const {now} = start(2, 0, 1)
  expect(document.title).toBe('(3) achat')
  expect(now(1)).toBe('(1) achat')
  expect(now(0, 0)).toBe('achat')
  now(4)
  vi.runAllTimers()
  expect(document.title).toBe('(4) achat')
})

it('doesn’t blink for a message that is read right away', () => {
  const {now} = start(5)
  expect(now(6)).toBe('(5) achat')
  now(5)
  vi.advanceTimersByTime(1900)
  now(6)
  vi.advanceTimersByTime(200)
  expect(document.title).toBe('(5) achat')
})

it('doesn’t wait longer because more keeps coming', () => {
  const {now} = start()
  now(1)
  vi.advanceTimersByTime(1500)
  now(2)
  vi.advanceTimersByTime(600)
  expect(document.title).toBe('(2) achat')
})

it('leaves nothing behind when someone signs out', () => {
  const {now, end} = start(4)
  now(5)
  now(6)
  end()
  vi.runAllTimers()
  expect(document.title).toBe('achat')
})

it('doesn’t wait while nobody looks at the tab', () => {
  const {now} = start()
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(true)
  expect(now(1)).toBe('(1) achat')
})

import {expect, it} from 'vitest'
import type {RoomSummary} from '@/chat/api'
import {arrangeRooms, withoutLeftBehind} from './arrangeRooms'

const room = (name: string, lastActivity: number, over: Partial<RoomSummary> = {}) => ({id: name, name, lastActivity, ...over}) as RoomSummary
const rooms = [
  room('Old', 1), room('New', 9), room('Pinned', 2, {favourite: true}), room('Invitation', 0, {invited: true}), room('Bulletin', 8, {lowPriority: true}),
]
const names = (list: readonly RoomSummary[]) => list.map(({name}) => name)

it('puts invitations first, then favourites, then the newest, and low priority apart', () => {
  const {main, low} = arrangeRooms(rooms, '')
  expect(names(main)).toEqual(['Invitation', 'Pinned', 'New', 'Old'])
  expect(names(low)).toEqual(['Bulletin'])
})

it('puts what a filter wants last after everything else', () => {
  const {main, low} = arrangeRooms([...rooms, room('Quiet and pinned', 10, {favourite: true}), room('Quiet', 11), room('Low and quiet', 12, {lowPriority: true})], '', ({name}) => /quiet/i.test(name))
  expect(names(main)).toEqual(['Invitation', 'Pinned', 'New', 'Old', 'Quiet and pinned', 'Quiet'])
  expect(names(low)).toEqual(['Bulletin', 'Low and quiet'])
})

it('finds a room by any part of its name wherever it’s kept, names that start with it first', () => {
  const {main, low} = arrangeRooms([room('Family news', 9), room('Newcomers', 1, {lowPriority: true}), room('Work', 5)], ' NEW ')
  expect(names(main)).toEqual(['Newcomers', 'Family news'])
  expect(low).toEqual([])
})

it('leaves out what was replaced, but not where something is new, or waits unsent', () => {
  const old = (name: string, over: Partial<RoomSummary> = {}) => room(name, 1, {leftBehind: true, ...over})
  const all = [room('New', 9), old('Old'), old('Unread', {unread: 1}), old('Mentioned', {mentions: 1}), old('Quiet', {quietNews: true}), old('Marked', {markedUnread: true}), old('Failed', {unsent: 'failed'}), old('Too late', {sentTooLate: true}), old('Draft')]
  expect(names(withoutLeftBehind(all, ({id}) => id === 'Draft'))).toEqual(names(all.filter(({id}) => id !== 'Old')))
})

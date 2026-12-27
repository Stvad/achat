import {expect, it} from 'vitest'
import type {RoomSummary} from '@/chat/api'
import {lineOf, type RowAt} from './roomLines'

const line = ({room, ...at}: Partial<Omit<RowAt, 'room'>> & {room?: Partial<RoomSummary>} = {}) => {
  const {mark, text} = lineOf({draft: '', filesWait: false, draftInThread: undefined, failed: undefined, waits: false, selected: false, ...at,
    room: {invited: false, preview: 'Bea: hi', newOnlyInThreads: 0, ...room} as RoomSummary})
  return mark === undefined ? text : [mark, text]
}

it('shows the newest message, or what’s new when that is only in threads', () => {
  expect(line()).toBe('Bea: hi')
  expect(line({room: {newOnlyInThreads: 2}})).toBe('2 new in threads')
})

it('says first what waits for this person', () => {
  const room = {newOnlyInThreads: 2}
  expect(line({room, draft: 'and so'})).toEqual(['Draft', 'and so'])
  expect(line({room, filesWait: true})).toEqual(['Draft', ''])
  expect(line({room, draftInThread: ''})).toEqual(['Draft in a thread', ''])
  expect(line({room, failed: 'hike.mp4', draft: 'and so'})).toEqual(['Not sent', 'hike.mp4'])
  expect(line({room, waits: true})).toEqual(['Not sent yet', 'Bea: hi'])
  expect(line({room: {...room, invited: true}, failed: 'x'})).toBe('You’re invited')
})

it('leaves out a draft that’s on the screen', () => {
  expect(line({draft: 'and so', filesWait: true, draftInThread: 'x', selected: true})).toBe('Bea: hi')
})

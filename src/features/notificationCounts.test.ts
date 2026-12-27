import {expect, it} from 'vitest'
import {createCounts} from './notificationCounts'

const room = (lastEventId: string | null, unreadInRoom: number, unread = unreadInRoom) => ({id: '!a:x', lastEventId, unreadInRoom, unread})
const reply = (eventId: string, notifying: number, threadId = '$t') => ({threadId, eventId, notifying, at: 0})

it('says how many are unread, and which messages that includes, also earlier ones', () => {
  const countsOf = createCounts()
  expect(countsOf(room('$1', 1), [])).toEqual({all: 1, room: 1, threads: {}, heard: ['$1']})
  expect(countsOf(room('$1', 1, 3), [reply('$a', 2), reply('$b', 0, '$u')])).toEqual({all: 3, room: 1, threads: {$t: 2, $u: 0}, heard: ['$1', '$a', '$b']})
  expect(countsOf(room('$2', 0), []).heard).toEqual(['$1', '$a', '$b', '$2'])
  expect(countsOf({...room(null, 0), id: '!b:x'}, []).heard, 'another room').toEqual([])
})

it('remembers the newest, also when one of those is the last again', () => {
  const countsOf = createCounts()
  for (let i = 0; i < 30; i++) countsOf(room(`$${i}`, 1), [])
  countsOf(room('$11', 1), [])
  const {heard} = countsOf(room('$30', 1), [])
  expect([heard.length, heard.includes('$11'), heard.at(-1)]).toEqual([20, true, '$30'])
})

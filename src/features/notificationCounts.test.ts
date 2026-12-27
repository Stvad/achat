import {expect, it} from 'vitest'
import {createCounts} from './notificationCounts'

const room = (lastEventId: string | null, unreadInRoom: number, unread = unreadInRoom) => ({id: '!a:x', lastEventId, unreadInRoom, unread})
const reply = (eventId: string, notifying: number, threadId = '$t', at = 0) => ({threadId, eventId, notifying, at})

it('says how many are unread in each place, and which messages that includes, also earlier ones', () => {
  const countsOf = createCounts()
  expect(countsOf(room('$1', 1), [])).toEqual({all: {left: 1, heard: ['$1']}, room: {left: 1, heard: ['$1']}, threads: {}})
  expect(countsOf(room('$2', 2, 4), [reply('$b', 0, '$u', 2), reply('$a', 2, '$t', 1)])).toEqual({
    all: {left: 4, heard: ['$1', '$a', '$b', '$2']}, room: {left: 2, heard: ['$1', '$2']}, threads: {$t: {left: 2, heard: ['$a']}, $u: {left: 0, heard: ['$b']}},
  })
  expect(countsOf({...room(null, 0), id: '!b:x'}, []).room, 'another room').toEqual({left: 0, heard: []})
})

it('doesn’t say that a thread’s number includes a reply before the thread does', () => {
  const countsOf = createCounts()
  expect(countsOf(room('$late', 0, 1), [reply('$a', 1)]).threads.$t).toEqual({left: 1, heard: ['$a']})
})

it('remembers the newest, also when one of those is the last again, and however many threads there are', () => {
  const countsOf = createCounts()
  for (let i = 0; i < 30; i++) countsOf(room(`$${i}`, 1), [])
  countsOf(room('$25', 1), [])
  const {room: {heard}, all} = countsOf(room('$30', 1), Array.from({length: 40}, (_, i) => reply(`$r${i}`, 1, `$t${i}`)))
  expect([heard.length, heard.slice(-2), all.heard.at(-1)]).toEqual([10, ['$25', '$30'], '$30'])
})

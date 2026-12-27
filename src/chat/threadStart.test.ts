import {expect, it} from 'vitest'
import type {TimelineItemView} from '@/engine/generated/protocol'
import {item} from './engine.testing'
import {withStart} from './threadStart'
import type {Timeline} from './timeline'

const start = (over = {}) => item('1', {event_id: '$root', ...over})
const reply = (id: string, over = {}) => item(id, {thread_root: '$root', ...over})
/** What a thread has by itself, and what its room has. */
const setUp = ({own = [], inRoom = [], ...over}: {own?: TimelineItemView[]; inRoom?: TimelineItemView[]; reachedStart?: boolean; isCutOff?: boolean}) => {
  const state = {items: own, reachedStart: false, isCutOff: false, isBehind: true, ...over}
  const room = {items: inRoom}
  return {state, room, thread: withStart(state as unknown as Timeline, '$root', () => room.items)}
}
const eventsOf = ({items}: Timeline) => items.map(({event_id}) => event_id)

it('begins with the message it’s about from the room, until it has that itself', () => {
  const {state, room, thread} = setUp({inRoom: [item('0'), start(), item('2')]})
  expect(eventsOf(thread)).toEqual(['$root'])
  expect(thread.reachedStart).toBe(true)
  const [{id}] = thread.items
  state.items = [reply('5')]
  expect(eventsOf(thread)).toEqual(['$root', '$5'])
  state.items = [start({id: '7'}), reply('5')]
  expect(eventsOf(thread), 'once').toEqual(['$root', '$5'])
  room.items = []
  expect(eventsOf(thread)).toEqual(['$root', '$5'])
  expect(thread.items[0].id, 'the same row').toBe(id)
  expect(thread.items[0], 'not drawn again for nothing').toBe(thread.items[0])
})

it('goes on being the thread for everything else', () => {
  const {state, thread} = setUp({inRoom: [start()]})
  expect(thread.isBehind).toBe(true)
  state.isBehind = false
  expect(thread.isBehind).toBe(false)
})

it('has older messages for as long as the room knows of replies that the thread lacks', () => {
  const {state, thread} = setUp({own: [reply('5')], inRoom: [start(), reply('4'), item('8'), reply('5')]})
  expect([eventsOf(thread), thread.reachedStart]).toEqual([['$root', '$5'], false])
  state.items = [reply('4'), reply('5')]
  expect(thread.reachedStart).toBe(true)
})

it('doesn’t miss what hasn’t been sent yet', () => {
  const {thread} = setUp({inRoom: [start(), reply('4', {event_id: null, send_state: {status: 'sending'}})]})
  expect(thread.reachedStart).toBe(true)
})

it('waits for the server when the room doesn’t have the message', () => {
  const {state, thread} = setUp({own: [reply('5')], inRoom: [item('8'), reply('5')]})
  expect([eventsOf(thread), thread.reachedStart]).toEqual([['$5'], false])
  state.reachedStart = true
  expect(thread.reachedStart).toBe(true)
})

it('only says that nobody can see how it began if that’s so', () => {
  const {room, thread} = setUp({isCutOff: true, reachedStart: true})
  expect(thread.isCutOff).toBe(true)
  room.items = [start()]
  expect(thread.isCutOff).toBe(false)
})

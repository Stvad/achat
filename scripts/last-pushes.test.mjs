// @vitest-environment node
// What the service worker notes of each push about a message (public/sw/pushes.js).
import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {device, GROUP} from './notificationDevice.mjs'

beforeEach(() => void vi.useFakeTimers({now: 100_000}))
afterEach(() => void vi.useRealTimers())
const pause = ms => new Promise(resolve => setTimeout(resolve, ms))
const message = {event: {type: 'm.room.message', content: {msgtype: 'm.text', body: 'Dinner at 7?'}}}

it('notes when one came before anything else, and when its notification was there', async () => {
  const phone = device({before: () => pause(700)})
  void phone.push({...message, sentAt: 97_500})
  await vi.advanceTimersByTimeAsync(100)
  expect(phone.kept['/pushes']).toEqual([{at: 100_000, agent: 'Browser/1', late: 2500}])
  await vi.advanceTimersByTimeAsync(2000)
  expect(phone.kept['/pushes']).toEqual([{at: 100_000, agent: 'Browser/1', late: 2500, shown: 700}])
})

it('leaves it at that it came if the service worker is ended before it’s shown', async () => {
  const phone = device({before: () => pause(700)})
  void phone.push({...message, sentAt: 97_500})
  await vi.advanceTimersByTimeAsync(100)
  phone.start()
  await phone.push({...message, threadId: undefined, sentAt: undefined}, 2000)
  expect(phone.kept['/pushes'].map(({late, shown}) => ({late, shown}))).toEqual([{late: 2500, shown: undefined}, {late: undefined, shown: 700}])
})

it('notes each of several at once, reactions too, and nothing of what they say', async () => {
  const phone = device()
  for (const event of [message.event, message.event, {type: 'm.reaction', content: {'m.relates_to': {event_id: '$one', key: '👍'}}}]) void phone.push({event, sentAt: 'soon'})
  await vi.advanceTimersByTimeAsync(5000)
  expect(phone.kept['/pushes'].map(note => Object.keys(note).toSorted())).toEqual(Array(3).fill(['agent', 'at', 'shown']))
  expect(new Set(phone.kept['/pushes'].map(({at}) => at)).size).toBe(3)
  expect(JSON.stringify(phone.kept['/pushes'])).not.toMatch(new RegExp(`Dinner|bob|\\$|${GROUP}`, 'i'))
})

it('still shows the notification if the storage never answers', async () => {
  const phone = device({put: () => new Promise(() => {})})
  await phone.push({...message, sentAt: 99_000}, 5000)
  expect(phone.now(GROUP)).toEqual(['Dinner', 'Bob: Dinner at 7?'])
})

import fc from 'fast-check'
import {expect, vi} from 'vitest'
import {fuzz} from '@/fuzz.testing'
import type {Arrival} from './api'
import {createArrivals} from './arrivals'
import type {ChatCore} from './core'
import {fakeEngine} from './engine.testing'

// The server gives both the notification and the message that's looked up, so either can be anything. What's certain has to be the message that was looked up: its sender,
// and its words without what the sender hid.

const words = fc.string({unit: fc.constantFrom('a', 'b', ' ', '\n', '\t', '>', '<', '*', 'é', '\u202E'), maxLength: 12})
const PEOPLE = fc.constantFrom('@bob:x', '@eve:x')
const HIDDEN = 'SECRET'
const message = fc.record({
  type: fc.constantFrom<unknown>('m.room.message', 'm.sticker', 'org.example.poll', 7, null),
  sender: fc.oneof({weight: 4, arbitrary: PEOPLE as fc.Arbitrary<unknown>}, fc.constantFrom<unknown>(null, 7, {})),
  body: fc.oneof({weight: 4, arbitrary: words as fc.Arbitrary<unknown>}, fc.constantFrom<unknown>(null, 7, [])),
  hides: fc.boolean(),
})
const sourceOf = ({type, sender, body, hides}: {type: unknown; sender: unknown; body: unknown; hides: boolean}) => ({type, sender,
  content: {msgtype: 'm.text', body: hides ? `${String(body)} ${HIDDEN}` : body, ...(hides && {format: 'org.matrix.custom.html', formatted_body: `<p>shown</p><span data-mx-spoiler>${HIDDEN}</span>`})}})

fuzz('what an extension hears as certain is what was looked up', 300, fc.asyncProperty(message, PEOPLE, fc.option(words), fc.constantFrom('found', 'lost', 'broken'), async (looked, notified, said, how) => {
  const source = sourceOf(looked)
  const eventSource = async () => {
    if (how === 'lost') throw new Error('not there')
    return {source: how === 'broken' ? '{' : JSON.stringify(source), encrypted: true, encryption: JSON.stringify({verification_state_now: 'Verified'})}
  }
  const {engine, emit} = fakeEngine({timeline: {eventSource}})
  const heard = vi.fn<(arrival: Arrival) => void>()
  createArrivals({engine, rooms: () => [{room_id: '!r:x', encrypted: true}]} as unknown as ChatCore).watch(heard)
  // Often it says the same as the message, as an honest server's does.
  emit({type: 'notification', notification: {room_id: '!r:x', event_id: '$one', sender: notified, body: said ?? String(looked.body), mention: false}})
  await vi.waitFor(() => expect(heard).toHaveBeenCalledOnce())
  const {senderId, text, trustIssue} = heard.mock.calls[0]![0]
  if (trustIssue) return
  expect(how).toBe('found')
  expect([senderId, notified]).toEqual([looked.sender, looked.sender])
  expect(text).not.toContain(HIDDEN)
  const visible = looked.hides ? 'shown…' : typeof looked.body === 'string' ? looked.body : ''
  if (looked.type === 'm.room.message') expect(text.replace(/\s/g, '')).toBe(visible.replace(/\s/g, ''))
}))

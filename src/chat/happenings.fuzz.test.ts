import fc from 'fast-check'
import {expect} from 'vitest'
import type {TimelineItemView} from '@/engine/generated/protocol'
import {fuzz} from '@/fuzz.testing'
import {item} from './engine.testing'
import {createHappenings} from './happenings'

// Whoever is in a room, and their server, choose what's in its events. They can't make a line say anything else.

const [ME, IDS] = ['@me:x', ['@me:x', '@a:x', '@b:x', '@c:x']]
const name = fc.option(fc.oneof(
  fc.string({unit: 'binary', maxLength: 60}),
  fc.string({unit: fc.constantFrom('A', 'n', ' ', '\n', '“', '”', '❞', 'ˮ', '״', '’', '\'', '.', '\u2800', '\u200B', '\u202E', '👍'), maxLength: 60}),
  fc.constantFrom('You', 'Ann', 'ANN'),
))
const person = fc.constantFrom(...IDS)
const membership = fc.record({
  kind: fc.constant('membership'), user_id: person, display_name: name,
  change: fc.constantFrom('joined', 'invitation_accepted', 'left', 'kicked', 'banned', 'kicked_and_banned', 'invited', 'other'),
})
const state = fc.record({
  kind: fc.constant('state_event'), event_type: fc.constantFrom('m.room.create', 'm.room.encryption', 'm.room.name', 'm.room.topic'), state_key: fc.constantFrom('', '', 'x'),
  content: fc.oneof(fc.anything(), fc.constant({algorithm: 'm.megolm.v1.aes-sha2'})), prev_content: fc.constantFrom(null, {}),
  change: fc.option(fc.record({kind: fc.constantFrom('room_name', 'room_topic'), name, previous: name})),
})
const event = fc.record({
  sender: fc.option(person, {freq: 9}), sender_name: name, sender_name_ambiguous: fc.boolean(), timestamp: fc.maxSafeNat(),
  content: fc.oneof(membership, state, fc.constant({kind: 'call_invite'}), fc.constant({kind: 'message', body: 'hi'})),
}).map(over => ({...over, row: over.content.kind === 'message' ? 'message' : 'event'}))
const events = fc.array(event, {maxLength: 15}).map(all => all.map((over, i) => item(`${i}`, over)))
const messagesOf = (items: readonly TimelineItemView[]) => new Set(items.filter(({content}) => content.kind === 'message').map(({id}) => id))

fuzz('names people on one short line, and nobody as you or as somebody else', 400, fc.property(events, items => {
  const found = createHappenings(ME)(items, messagesOf(items), () => true)
  const called = new Map<string, string>()
  for (const {person, by, name, at} of found) {
    expect(new Date(at).getTime()).not.toBeNaN()
    for (const one of [person, by]) {
      expect(one.me).toBe(one.id === ME)
      expect(one.name.trim()).not.toBe('')
      expect(one.name.toLowerCase()).not.toBe('you')
      expect(called.get(one.name) ?? one.id).toBe(one.id)
      called.set(one.name, one.id)
    }
    for (const line of [person.name, by.name, name ?? '']) {
      expect(line).not.toMatch(/[\p{Cc}\u2028\u2029\u202A-\u202E\u2066-\u2069\u2800]/u)
      expect([...line].length).toBeLessThan(75)
      expect(line).not.toMatch(/[“”„‟«»❝❞"ˮ״]|['’‘]\p{Default_Ignorable_Code_Point}*['’‘]/u)
    }
  }
}))

fuzz('puts each after a message that’s shown, in their order', 300, fc.property(events, items => {
  const shown = messagesOf(items)
  const at = (id: string | null) => items.findIndex(one => one.id === id)
  const found = createHappenings(ME)(items, shown, () => true)
  expect(found.map(({id}) => at(id))).toEqual(found.map(({id}) => at(id)).toSorted((a, b) => a - b))
  for (const {id, after} of found) expect(after).toBe(items.slice(0, at(id)).findLast(one => shown.has(one.id))?.id ?? null)
}))

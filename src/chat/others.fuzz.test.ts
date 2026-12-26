import fc from 'fast-check'
import {expect} from 'vitest'
import {fuzz} from '@/fuzz.testing'
import {item} from './engine.testing'
import {tellApart} from './lookalike'
import {firstUnread, seenBy} from './reading'
import {readSource} from './replies'

// What people see of each other: names that can't be taken for someone else's, and who has read what.

const id = fc.string({unit: fc.constantFrom('a', 'b', 'o', 'z', '1', '.', '_'), minLength: 1, maxLength: 4}).map(name => `@${name}:x`)
const letter = fc.constantFrom('a', 'A', 'b', 'o', 'z', '1', ' ', '  ', '\u00A0', '\u200B', '\u200D', '\u034F', '\uFE0F', 'ａ', 'ﬁ', 'fi', '@', ':x', '(', ')', '\u202E')
const name = fc.option(fc.oneof(fc.string({unit: letter, maxLength: 5}), id, fc.tuple(fc.string({unit: letter, maxLength: 3}), id).map(([start, other]) => `${start} (${other})`)))

/** What an eye makes of a name, put more bluntly than the code does it. */
const looks = (text: string) => text.normalize('NFKD').replace(/[\p{M}\p{Cf}]/gu, '').replace(/[\p{Zs}\s]+/gu, ' ').trim().toLowerCase()

fuzz('no two people in a room look the same', 400, fc.property(fc.uniqueArray(fc.record({id, name}), {selector: person => person.id, minLength: 2, maxLength: 5}), people => {
  const shown = tellApart(people)
  const all = people.map(person => looks(shown.get(person.id)!))
  expect(new Set(all).size).toBe(all.length)
  for (const person of people) expect(shown.get(person.id)).not.toBe('')
}))

const ME = '@me:x'
const readers = fc.uniqueArray(fc.constantFrom('@a:x', '@b:x', '@c:x', ME), {maxLength: 3})
const timeline = fc.array(fc.record({from: fc.constantFrom(ME, '@a:x', '@b:x'), readBy: readers, kind: fc.constantFrom('text', 'text', 'redacted', 'state'), sent: fc.boolean(), at: fc.nat(3)}), {maxLength: 12})
  .map(all => {
    let at = 0
    return all.map(({from, readBy, kind, sent, at: later}, i) => item(`m${i}`, {
      sender: from, is_own: from === ME, read_by: readBy, event_id: sent || from !== ME ? `$m${i}` : null, timestamp: at += later,
      ...(kind === 'redacted' && {content: {kind: 'redacted'}}), ...(kind === 'state' && {row: 'state', content: {kind: 'membership'}}),
    }))
  })
const shows = ({row, content}: ReturnType<typeof item>) => row === 'message' && content.kind !== 'redacted'

fuzz('says who has seen what, each person once, at the last of your messages they reached', 300, fc.property(timeline, items => {
  const seen = seenBy(items)
  for (const reader of ['@a:x', '@b:x', '@c:x', ME]) {
    const places = items.filter(({event_id}) => event_id && seen.get(event_id)?.includes(reader))
    // Straight from the rule: the last own message at or before what they read, unless they wrote after it.
    const reached = items.findLastIndex(({read_by}) => read_by.includes(reader))
    const mine = items.slice(0, reached + 1).findLastIndex(one => one.is_own && shows(one) && one.event_id)
    const wroteSince = items.slice(mine + 1).some(one => shows(one) && one.sender === reader)
    expect(places.map(({id: place}) => place)).toEqual(reader === ME || mine < 0 || wroteSince ? [] : [items[mine].id])
  }
}))

fuzz('finds the first message of others after what was read', 300, fc.property(timeline, fc.nat(12), (items, pick) => {
  const read = items[pick]
  if (!read?.event_id) return
  const {known, item: first} = firstUnread(items, {eventId: read.event_id, at: null})
  expect(known).toBe(true)
  expect(first).toBe(items.slice(pick + 1).find(one => !one.is_own && shows(one)))
}))

fuzz('reads an event that is looked up by itself, whatever is in it', 300, fc.property(
  fc.oneof(fc.dictionary(fc.constantFrom('sender', 'content', 'type'), fc.jsonValue()), fc.record({sender: id, content: fc.dictionary(fc.constantFrom('body', 'm.relates_to'), fc.oneof(fc.jsonValue(), fc.string()))})), event => {
    const read = readSource(JSON.stringify(event))
    if (read) expect([typeof read.sender, typeof read.text]).toEqual(['string', 'string'])
  }))

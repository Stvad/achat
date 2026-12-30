import fc from 'fast-check'
import {expect} from 'vitest'
import {fuzz} from '@/fuzz.testing'
import type {ChatCore} from './core'
import {fakeEngine, item} from './engine.testing'
import {tellApart} from './lookalike'
import {firstUnread, readUpTo, seenBy, type Signs} from './reading'
import {createReplies, readSource} from './replies'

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
const person = fc.constantFrom('@a:x', '@b:x', '@c:x', ME)
const readers = fc.uniqueArray(person, {maxLength: 3})
const timeline = fc.array(fc.record({from: fc.constantFrom(ME, '@a:x', '@b:x'), readBy: readers, reactedBy: fc.option(person), kind: fc.constantFrom('text', 'text', 'notice', 'redacted', 'state'), sent: fc.boolean(), at: fc.nat(3)}), {maxLength: 12})
  .map(all => {
    let at = 0
    return all.map(({from, readBy, reactedBy, kind, sent, at: later}, i) => item(`m${i}`, {
      sender: from, is_own: from === ME, read_by: readBy, reactions: reactedBy ? [{key: '❤️', senders: [reactedBy]}] : [], event_id: sent || from !== ME ? `$m${i}` : null, timestamp: at += later,
      ...(kind === 'notice' && {content: {kind: 'message', msgtype: 'notice', body: 'x'}}),
      ...(kind === 'redacted' && {content: {kind: 'redacted'}}), ...(kind === 'state' && {row: 'state', content: {kind: 'membership'}}),
    }))
  })
const isNotice = ({content}: ReturnType<typeof item>) => content.kind === 'message' && content.msgtype === 'notice'
const shows = ({row, content}: ReturnType<typeof item>) => row === 'message' && content.kind !== 'redacted'

/** What each has said, at one of the messages or at something that isn't shown, and at what time the engine only guesses. */
const signs = fc.record({told: fc.dictionary(person, fc.record({at: fc.nat(11), isShown: fc.boolean(), time: fc.nat(11)}), {maxKeys: 3}), guesses: fc.uniqueArray(fc.nat(11))})
fuzz('says where each person is: at the last message they’ve read, once, and never where only a program, a state change or a guess speaks for them', 300, fc.property(timeline, signs, (all, {told: said, guesses}) => {
  const items = all.map((one, i) => ({...one, read_timestamps: Object.fromEntries(one.read_by.map(id => [id, i]))}))
  const told = new Map(Object.entries(said).map(([id, {at, isShown, time}]) => [id, {eventId: isShown ? items[at]?.event_id ?? '$other' : `$hidden${at}`, at: time}]))
  const now: Signs = {told, isGuess: (_, at) => guesses.includes(at), sentAt: eventId => (eventId.startsWith('$hidden') ? items[Number(eventId.slice(7))]?.timestamp ?? null : null)}
  const seen = seenBy(items, ME, null, now)
  for (const reader of ['@a:x', '@b:x', '@c:x', ME]) {
    const places = items.filter(({event_id}) => event_id && seen.get(event_id)?.some(({id}) => id === reader))
    const isWriting = (one: typeof items[number]) => one.sender === reader && shows(one) && !isNotice(one)
    const [receipt, hidden] = [told.get(reader), now.sentAt(told.get(reader)?.eventId ?? '')]
    const reached = Math.max(
      items.findLastIndex(one => isWriting(one) || (shows(one) && one.reactions.some(({senders}) => senders.includes(reader)))),
      items.findLastIndex(({event_id}) => event_id !== null && event_id === receipt?.eventId),
      hidden === null ? -1 : items.findLastIndex(({event_id, timestamp}) => event_id !== null && timestamp <= hidden),
      items.findLastIndex((one, i) => one.read_by.includes(reader) && (receipt ? receipt.at === i : one.sender !== reader && !guesses.includes(i))),
    )
    const there = items.slice(0, reached + 1).findLast(one => shows(one) && one.event_id)
    expect(places.map(({id: place}) => place)).toEqual(reader === ME || !there || isWriting(there) ? [] : [there.id])
    // The same as whoever has read one's own messages goes by, unless they wrote something after the last of them.
    const ownRead = items.slice(0, reached + 1).findLast(one => one.is_own && shows(one) && one.event_id)
    if (reader !== ME) expect(readUpTo(items, reader, null, now)).toBe(ownRead?.timestamp ?? 0)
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

/** What a reply shows of a message that isn't loaded, with these events on the server. */
const quoteOf = async (events: Record<string, {source: unknown; encrypted: boolean; encryption: string | null}>) => {
  const {engine} = fakeEngine({
    timeline: {eventSource: async ({event_id}: {event_id: string}) => ({...events[event_id], source: JSON.stringify(events[event_id].source)})},
    members: {list: async () => []},
  })
  const {api, quoteIn} = createReplies({engine, changed: async () => {}, onDispose: () => {}} as unknown as ChatCore, {isEncrypted: () => true, isLoaded: () => false, read: () => null})
  await api.load({roomId: '!r:x', replyTo: {id: '$q'}, linked: []} as never)
  return quoteIn('!r:x', item('a', {in_reply_to: {event_id: '$q'}}), new Map())
}
const VERIFIED = {level: null, how: {encrypted: true, encryption: JSON.stringify({verification_state_now: 'Verified'})}}
const RESTORED = {level: 'sign', how: {encrypted: true, encryption: JSON.stringify({verification_state_now: {Unverified: {None: 'InsecureSource'}}})}}
const UNSIGNED = {level: 'warning', how: {encrypted: true, encryption: JSON.stringify({verification_state_now: {Unverified: 'UnsignedDevice'}})}}
const CLEAR = {level: 'warning', how: {encrypted: false, encryption: null}}
const trust = fc.constantFrom(VERIFIED, RESTORED, UNSIGNED, CLEAR)
const levels = [null, 'sign', 'warning'] as const
/** Each makes it something other than an edit of that message by whoever wrote it. */
const spoil = fc.subarray(['sender', 'type', 'about', 'kind', 'state', 'words', 'originalIsEdit', 'originalIsState'] as const, {maxLength: 2})
const odd = fc.oneof(fc.jsonValue(), fc.string())

fuzz('quotes the words of an edit only if it’s a real one, and hides no warning', 400, fc.asyncProperty(spoil, trust, trust, odd, async (wrong, first, second, junk) => {
  const is = (what: typeof wrong[number]) => wrong.includes(what)
  const original = {
    event_id: '$q', type: 'm.room.message', sender: '@b:x', unsigned: {'m.relations': {'m.replace': {event_id: '$e'}}}, ...(is('originalIsState') && {state_key: ''}),
    content: {body: 'before', ...(is('originalIsEdit') && {'m.relates_to': {rel_type: 'm.replace', event_id: '$z'}})},
  }
  const edit = {
    event_id: '$e', type: is('type') ? 'm.sticker' : 'm.room.message', sender: is('sender') ? '@c:x' : '@b:x', ...(is('state') && {state_key: ''}),
    content: {body: '* after', 'm.new_content': is('words') ? {body: {junk}} : {body: 'after'}, 'm.relates_to': {rel_type: is('kind') ? 'm.thread' : 'm.replace', event_id: is('about') ? '$other' : '$q'}},
  }
  const quote = await quoteOf({$q: {source: original, ...first.how}, $e: {source: edit, ...second.how}})
  const isReal = !wrong.length && !(first.how.encrypted && !second.how.encrypted)
  expect(quote?.text).toBe(isReal ? 'after' : 'before')
  const worst = Math.max(levels.indexOf(first.level as null), isReal ? levels.indexOf(second.level as null) : 0)
  expect(quote?.trustIssue?.level ?? null).toBe(levels[worst])
}))

fuzz('copes with whatever is in place of an edit', 300, fc.asyncProperty(odd, odd, fc.constantFrom('unsigned', 'm.relations', 'm.replace', 'event', 'content', 'm.new_content', 'm.relates_to'), async (junk, more, where) => {
  const put = (name: typeof where, usual: unknown) => (where === name ? junk : usual)
  // The engine reads it as an event first, so it's always an object.
  const original = {event_id: '$q', type: 'm.room.message', sender: '@b:x', content: {body: 'before'}, unsigned: put('unsigned', {'m.relations': put('m.relations', {'m.replace': put('m.replace', {event_id: '$e'})})})}
  const edit = where === 'event' ? {content: junk} : {type: 'm.room.message', sender: '@b:x', content: put('content', {body: more, 'm.new_content': put('m.new_content', {body: 'after'}), 'm.relates_to': put('m.relates_to', {rel_type: 'm.replace', event_id: '$q'})})}
  const quote = await quoteOf({$q: {source: original, ...VERIFIED.how}, $e: {source: edit, ...VERIFIED.how}})
  expect(quote).toMatchObject({state: 'known', senderName: '@b:x'})
  expect(typeof quote?.text).toBe('string')
}))

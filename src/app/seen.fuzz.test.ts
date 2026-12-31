import fc from 'fast-check'
import {describe, expect, it} from 'vitest'
import type {Message} from '@/chat/api'
import {fuzz, mostly} from '@/fuzz.testing'
import {allUnread, isTooFarBack, look as lookOn, NOTHING_SEEN, readable, readBefore, unseenIn, type Seen} from './seen'

const say = (n: number, over: Partial<Message> = {}) => ({id: `${n}`, eventId: `$${n}`, sentAt: n, mine: false, highlighted: false, ...over}) as Message
const all = (length: number, mentions: number[] = [], mine: number[] = []) => Array.from({length}, (_, n) => say(n, {highlighted: mentions.includes(n), mine: mine.includes(n)}))
const beginAt = (messages: readonly Message[], unreadFrom: string | null): Seen => ({...NOTHING_SEEN, read: readBefore(messages, unreadFrom)})
const look = (messages: readonly Message[], seen: Seen, first: number, last: number, way = messages.slice(first, last + 1)) => lookOn(messages, seen, first, last, way)
const show = (messages: readonly Message[], seen: Seen) => {
  const {below, mentions} = unseenIn(messages, seen)
  return {below: below.length, mentions: mentions.map(({sentAt}) => sentAt), readable: readable(messages, seen)}
}

describe('what somebody hasn’t seen', () => {
  it('is nothing when a conversation without anything unread opens, and then what comes', () => {
    const seen = beginAt(all(10, [3]), null)
    expect(show(all(10, [3]), seen)).toEqual({below: 0, mentions: [], readable: 10})
    expect(show(all(14, [3, 12], [11]), seen)).toEqual({below: 3, mentions: [12], readable: 12})
    expect(show(all(2, [1]), beginAt([], null)), 'also where nothing was').toEqual({below: 2, mentions: [1], readable: 1})
  })

  it('begins at the first unread one, and ends where they’ve got to', () => {
    const messages = all(20, [2, 8, 15])
    const seen = beginAt(messages, '$5')
    expect(show(messages, seen)).toEqual({below: 15, mentions: [8, 15], readable: 8})
    const further = look(messages, seen, 5, 9)
    expect(show(messages, further)).toEqual({below: 10, mentions: [15], readable: 15})
    expect(show(messages, look(messages, further, 0, 3)), 'also after going back up').toEqual({below: 10, mentions: [15], readable: 15})
  })

  it('is nothing before it’s known what was read, and nothing counts as read', () => {
    expect(show(all(20, [8]), look(all(20, [8]), NOTHING_SEEN, 10, 19))).toEqual({below: 0, mentions: [], readable: 0})
    expect(readBefore(all(20), '$elsewhere')).toBeNull()
  })

  it.each([
    ['the first unread one', [5], 6], ['the last read one', [4], 5], ['both', [4, 5], 6], ['both, and more before them', [2, 3, 4, 5], 6],
  ])('still begins there when %s was deleted', (_, gone, next) => {
    const messages = all(20, [2, 3, 8]).filter(({sentAt}) => !gone.includes(sentAt))
    const {read} = beginAt(all(20), '$5')
    expect(unseenIn(messages, {...NOTHING_SEEN, read}).below[0].sentAt).toBe(next)
    expect(show(messages, {...NOTHING_SEEN, read}).mentions).toEqual([8])
  })

  it('lets nothing count as read while the list has started over with later ones only', () => {
    const seen = beginAt(all(20, [8]), '$5')
    const anew = all(40, [8, 30]).slice(25)
    expect(isTooFarBack(anew, seen)).toBe(true)
    expect(show(anew, seen)).toEqual({below: 15, mentions: [30], readable: 0})
    expect(show(anew, {...seen, read: allUnread(anew)}), 'unless nobody can say').toEqual({below: 15, mentions: [30], readable: 5})
    expect(show(all(40, [8, 30]), {...seen, read: allUnread(anew)}), 'and what’s loaded later was there before').toEqual({below: 15, mentions: [30], readable: 30})
  })

  it('doesn’t go by the time of a mention, which can be wrong', () => {
    const messages = all(20, [8]).map(message => (message.sentAt === 8 ? {...message, sentAt: -50} : message))
    const seen = look(messages, beginAt(messages, '$5'), 15, 19, messages)
    expect(show(messages, seen).mentions).toEqual([-50])
    expect(show(messages.filter(({sentAt}) => sentAt >= 0), seen)).toEqual({below: 0, mentions: [], readable: 19})
  })

  it('doesn’t make a new object when nothing changed', () => {
    const messages = all(20, [8])
    const seen = look(messages, beginAt(messages, '$5'), 15, 19)
    expect(look(messages, seen, 15, 19)).toBe(seen)
  })
})

const step = fc.oneof(
  fc.record({act: fc.constant('look' as const), from: fc.nat(60), rows: fc.integer({min: 1, max: 8}), isJump: fc.boolean()}),
  fc.record({act: fc.constant('finish' as const)}),
  fc.record({act: fc.constant('arrive' as const), count: fc.integer({min: 1, max: 12})}),
  fc.record({act: fc.constant('startOver' as const), keeps: fc.integer({min: 1, max: 10})}),
  fc.record({act: fc.constant('loadOlder' as const), count: fc.integer({min: 1, max: 15})}),
  fc.record({act: fc.constant('readElsewhere' as const), upTo: fc.nat(60)}),
  fc.record({act: fc.constant('toggleMention' as const), which: fc.nat(59)}),
  fc.record({act: fc.constant('remove' as const), which: fc.nat(59)}),
  fc.record({act: fc.constant('ask' as const), works: mostly}),
  fc.record({act: fc.constant('read' as const)}),
)
fuzz('a mention is held until it was on the screen, what was jumped over until it was passed, and both until the account has read past it, whatever other devices, new lists and changes do', 500, fc.property(
  fc.array(fc.record({highlighted: fc.boolean(), mine: fc.boolean()}), {minLength: 60, maxLength: 60}), fc.integer({min: 1, max: 20}), fc.integer({min: -1, max: 19}), fc.array(step, {maxLength: 30}),
  (kinds, atFirst, readAtFirst, steps) => {
    const said = kinds.map((kind, n) => say(n, kind))
    let [length, loadedFrom, renamed] = [atFirst, 0, 0]
    const deleted = new Set<number>()
    const wereShown = new Set<number>()
    const werePassed = new Set<number>()
    let [view, doneTo] = [0, -1]
    /** The last that the account has read, and what that was when somebody asked. */
    let accountRead = Math.min(readAtFirst, atFirst - 1)
    let known = accountRead
    const list = (from = loadedFrom) => said.slice(from, length).filter(({sentAt}) => !deleted.has(sentAt)).map(message => ({...message, id: `${renamed} ${message.sentAt}`}))
    let seen = NOTHING_SEEN
    const ask = () => {
      known = accountRead
      const from = list(0).find(({sentAt, mine}) => sentAt > accountRead && !mine)
      if (from) loadedFrom = Math.min(loadedFrom, from.sentAt)
      else if (accountRead < loadedFrom) loadedFrom = Math.max(0, accountRead)
      seen = {...seen, read: readBefore(list(), from?.eventId ?? null)}
    }
    ask()
    const isNew = ({sentAt, highlighted, mine}: Message) => sentAt > known && highlighted && !mine && !wereShown.has(sentAt)
    for (const now of steps) {
      if (now.act === 'arrive') length = Math.min(said.length, length + now.count)
      if (now.act === 'startOver') [renamed, loadedFrom] = [renamed + 1, Math.max(0, length - now.keeps)]
      if (now.act === 'loadOlder') loadedFrom = Math.max(0, loadedFrom - now.count)
      if (now.act === 'readElsewhere') accountRead = Math.max(accountRead, Math.min(now.upTo, length - 1))
      if (now.act === 'toggleMention') said[now.which] = {...said[now.which], highlighted: !said[now.which].highlighted}
      if (now.act === 'remove') deleted.add(now.which)
      if (now.act === 'ask') {
        if (now.works) ask()
        else if (isTooFarBack(list(), seen)) {
          // Nobody can say what came before, so only what's here can be held.
          seen = {...seen, read: allUnread(list())}
          known = list()[0].sentAt - 1
        }
      }
      // It's asked again whenever the newest message is another one. Only from an empty list, nothing can be told until then.
      if (seen.read && !seen.read.from && !seen.read.upTo && list().length) ask()
      const messages = list()
      if (now.act === 'look' && messages.length) {
        const first = Math.min(now.from, messages.length - 1)
        const end = first + now.rows - 1
        const way: [number, number] = now.isJump ? [first, end] : [Math.min(first, view), Math.max(end, view)]
        seen = look(messages, seen, first, end, messages.slice(way[0], way[1] + 1))
        messages.slice(way[0], way[1] + 1).forEach(({sentAt}) => werePassed.add(sentAt))
        view = first
        messages.slice(first, first + now.rows).forEach(({sentAt}) => wereShown.add(sentAt))
      }
      if (now.act === 'finish' && messages.length) {
        const newest = messages.at(-1)!
        ;[seen, doneTo] = [{...seen, doneTo: newest}, newest.sentAt]
      }
      const canRead = messages.slice(0, readable(messages, seen))
      if (now.act === 'read') accountRead = Math.max(accountRead, canRead.at(-1)?.sentAt ?? -1)

      const {below, mentions, skipped} = unseenIn(messages, seen)
      const numbers = (some: readonly Message[]) => some.map(({sentAt}) => sentAt)
      expect(numbers(mentions), 'the way leads to each').toEqual(numbers(messages.filter(isNew)))
      const furthest = Math.max(-1, ...messages.map(({sentAt}) => (werePassed.has(sentAt) ? sentAt : -1)))
      const isJumpedOver = ({sentAt, mine}: Message) => !mine && sentAt > known && sentAt > doneTo && !werePassed.has(sentAt) && sentAt < furthest
      expect(numbers(skipped)).toEqual(isTooFarBack(messages, seen) ? [] : numbers(messages.filter(isJumpedOver)))
      if (skipped.length) expect(numbers(canRead).filter(n => n >= skipped[0].sentAt), 'none of those is read').toEqual([])
      expect(numbers(below)).toEqual(numbers(messages.filter(({sentAt, mine}) => !mine && sentAt > Math.max(known, ...messages.map(one => (wereShown.has(one.sentAt) ? one.sentAt : -1))))))
      if (now.act === 'ask' && now.works) {
        expect(numbers(mentions).filter(n => n <= accountRead), 'nothing is held once the account has read past it').toEqual([])
        expect(messages.length === canRead.length || mentions.length + skipped.length > 0, 'and nothing else holds').toBe(true)
      }
      const held = list(0).filter(isNew)
      if (held.length) expect(numbers(canRead).filter(n => n >= held[0].sentAt), 'none is lost').toEqual([])
    }
  }))

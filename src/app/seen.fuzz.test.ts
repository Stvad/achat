import fc from 'fast-check'
import {describe, expect, it} from 'vitest'
import type {Message} from '@/chat/api'
import {fuzz} from '@/fuzz.testing'
import {beginAt, look, unseenIn, type Seen} from './seen'

const say = (n: number, over: Partial<Message> = {}) => ({id: `${n}`, eventId: `$${n}`, sentAt: n, mine: false, highlighted: false, ...over}) as Message
const all = (length: number, mentions: number[] = [], mine: number[] = []) => Array.from({length}, (_, n) => say(n, {highlighted: mentions.includes(n), mine: mine.includes(n)}))
const show = (messages: readonly Message[], seen: Seen) => {
  const {below, mentions} = unseenIn(messages, seen)
  return {below: below.length, mentions: mentions.map(({sentAt}) => sentAt)}
}

describe('what somebody hasn’t seen', () => {
  it('is nothing when a conversation without anything unread opens, and then what comes', () => {
    const seen = beginAt(all(10, [3]), null)
    expect(show(all(10, [3]), seen)).toEqual({below: 0, mentions: []})
    expect(show(all(14, [3, 12], [11]), seen)).toEqual({below: 3, mentions: [12]})
  })

  it('begins at the first unread one, and ends where they’ve got to', () => {
    const messages = all(20, [2, 8, 15])
    const seen = beginAt(messages, '$5')
    expect(show(messages, seen)).toEqual({below: 15, mentions: [8, 15]})
    const further = look(messages, seen, 5, 9)
    expect(show(messages, further)).toEqual({below: 10, mentions: [15]})
    expect(show(messages, look(messages, further, 0, 3)), 'also after going back up').toEqual({below: 10, mentions: [15]})
  })

  it('still has a mention that they jumped past, until it’s on the screen', () => {
    const messages = all(20, [8, 15])
    const atEnd = look(messages, look(messages, beginAt(messages, '$5'), 5, 6), 16, 19)
    expect(show(messages, atEnd)).toEqual({below: 0, mentions: [8, 15]})
    const there = look(messages, atEnd, 6, 10)
    expect(show(messages, there)).toEqual({below: 0, mentions: [15]})
  })

  it('knows where they were when the list starts over, also if that message is gone', () => {
    const seen = look(all(20), beginAt(all(20), null), 15, 19)
    const anew = all(24, [22]).slice(12).map((message, i) => ({...message, id: `new ${i}`}))
    expect(show(anew, seen)).toEqual({below: 4, mentions: [22]})
    expect(show(anew.filter(({sentAt}) => sentAt !== 19), seen)).toEqual({below: 4, mentions: [22]})
  })

  it('forgets a mention that was deleted', () => {
    const messages = all(20, [8])
    const passed = look(messages, beginAt(messages, '$5'), 15, 19)
    expect(show(messages.filter(({sentAt}) => sentAt !== 8), passed).mentions).toEqual([])
  })

  it('doesn’t make a new object when nothing changed', () => {
    const messages = all(20, [8])
    const seen = look(messages, beginAt(messages, '$5'), 15, 19)
    expect(look(messages, seen, 15, 19)).toBe(seen)
    expect(look(messages, seen, 2, 4)).toBe(seen)
  })
})

const step = fc.record({from: fc.nat(40), rows: fc.integer({min: 1, max: 8}), arrives: fc.nat(6), startsOver: fc.boolean()})
fuzz('no mention is lost before it was on the screen, none stays after, and what’s below is what nobody got to', 300, fc.property(
  fc.array(fc.record({highlighted: fc.boolean(), mine: fc.boolean()}), {minLength: 60, maxLength: 60}), fc.integer({min: 1, max: 20}), fc.option(fc.nat(19)), fc.array(step, {maxLength: 15, size: 'max'}),
  (kinds, atFirst, unread, steps) => {
    let [length, dropped, renamed] = [atFirst, 0, 0]
    const messages = () => kinds.slice(0, length).map((kind, n) => say(n, {...kind, id: `${renamed} ${n}`})).slice(dropped)
    const start = unread === null || unread >= atFirst ? atFirst : unread
    let seen = beginAt(messages(), start === atFirst ? null : `$${start}`)
    const wereShown = new Set<number>()
    let furthest = start - 1
    for (const {from, rows, arrives, startsOver} of steps) {
      length = Math.min(kinds.length, length + arrives)
      if (startsOver) {
        renamed++
        dropped = Math.min(from, length - 1, furthest < 0 ? 0 : furthest) // what comes after that is never missing
      } else dropped = 0
      const list = messages()
      const first = Math.min(from, list.length - 1)
      const last = Math.min(first + rows - 1, list.length - 1)
      seen = look(list, seen, first, last)
      list.slice(first, last + 1).forEach(({sentAt}) => wereShown.add(sentAt))
      furthest = Math.max(furthest, list[last].sentAt)
      dropped = 0
      const {below, mentions} = unseenIn(messages(), seen)
      expect(below.map(({sentAt}) => sentAt)).toEqual(messages().filter(({sentAt, mine}) => sentAt > furthest && !mine).map(({sentAt}) => sentAt))
      expect(mentions.map(({sentAt}) => sentAt)).toEqual(messages().filter(({sentAt, mine, highlighted}) => highlighted && !mine && sentAt >= start && !wereShown.has(sentAt)).map(({sentAt}) => sentAt))
    }
  }))

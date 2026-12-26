import {beforeEach, describe, expect, it, vi} from 'vitest'
import type {TimelineItemView} from '@/engine/generated/protocol'
import type {ChatCore} from './core'
import {fakeEngine, item} from './engine.testing'
import {createReading, firstUnread, seenBy} from './reading'

const isMessage = ({content}: TimelineItemView) => content.kind === 'message'
const at = (name: string, timestamp: number, over: object = {}) => item(name, {timestamp, ...over})
const mine = {is_own: true, sender: '@me:x'}

describe('the first unread message', () => {
  const items = [at('a', 1), at('b', 2), at('mine', 3, mine), at('join', 4, {content: {kind: 'membership'}}), at('c', 5)]
  const first = (eventId: string, time: number) => firstUnread(items, {eventId, at: time}, isMessage)

  it('is the next one from someone else', () => {
    expect(first('$a', 1).item?.id).toBe('b')
    expect(first('$b', 2).item?.id).toBe('c')
    expect(first('$c', 5)).toEqual({known: true, item: undefined})
  })

  it('goes by time after reading something that isn’t shown', () => {
    expect(first('$reaction', 2).item?.id).toBe('c')
  })

  it('isn’t known when what was read last is further back than what’s loaded', () => {
    expect(first('$older', 0)).toEqual({known: false})
    expect(firstUnread([], {eventId: '$a', at: 1}, isMessage).known).toBe(false)
  })
})

describe('who has seen a message', () => {
  const read = (...by: string[]) => ({read_by: by})
  it('shows each person at the last of my messages they have read', () => {
    const items = [at('1', 1, {...mine, ...read('@c:x')}), at('2', 2, {...mine}), at('3', 3, {content: {kind: 'membership'}, ...read('@b:x')}), at('4', 4, mine)]
    expect(seenBy(items, isMessage)).toEqual(new Map([['$2', ['@b:x']], ['$1', ['@c:x']]]))
  })

  it('leaves out who has written since, and me', () => {
    const items = [at('1', 1, {...mine, ...read('@me:x')}), at('2', 2, {sender: '@b:x', ...read('@b:x')})]
    expect(seenBy(items, isMessage)).toEqual(new Map())
  })
})

describe('what others are told', () => {
  beforeEach(() => localStorage.clear())
  const setUp = () => {
    const [setReadReceipts, setTyping] = [vi.fn(async () => null), vi.fn(async () => null)]
    const {engine} = fakeEngine({account: {setReadReceipts}, messages: {setTyping}, timeline: {}})
    const {api} = createReading({engine, changed: async () => {}} as unknown as ChatCore, {} as never, () => ({}) as never, isMessage)
    return {api, setReadReceipts, setTyping}
  }

  it('says nothing about typing when that’s off, and remembers it', async () => {
    const {api, setTyping} = setUp()
    await api.setTyping('!r:x', true)
    expect(setTyping, 'nothing is told unasked').not.toHaveBeenCalled()
    await api.share({reading: true, typing: true})
    await api.setTyping('!r:x', true)
    expect(setTyping).toHaveBeenCalledTimes(1)
    await api.share({typing: false})
    await api.setTyping('!r:x', true)
    expect(setTyping).toHaveBeenCalledTimes(1)
    expect(setUp().api.sharing()).toEqual({reading: true, typing: false})
  })

  it('keeps receipts private from the start once turned off', async () => {
    await setUp().api.share({reading: true})
    expect(setUp().setReadReceipts).toHaveBeenLastCalledWith({public: true})
    await setUp().api.share({reading: false})
    expect(setUp().setReadReceipts).toHaveBeenLastCalledWith({public: false})
  })

  it('tells nothing when the choice can’t be read', () => {
    localStorage.setItem('achat.sharing', '{broken')
    expect(setUp().api.sharing()).toEqual({reading: false, typing: false})
  })
})

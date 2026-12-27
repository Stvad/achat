import {beforeEach, describe, expect, it, vi} from 'vitest'
import type {ChatCore} from './core'
import {fakeEngine, item} from './engine.testing'
import type {Timeline} from './timeline'
import {createReading, firstUnread, seenBy} from './reading'

const at = (name: string, timestamp: number, over: object = {}) => item(name, {timestamp, ...over})
const mine = {is_own: true, sender: '@me:x'}

describe('the first unread message', () => {
  const items = [at('a', 1), at('b', 2), at('mine', 3, mine), at('join', 4, {row: 'state', content: {kind: 'membership'}}), at('c', 5)]
  const first = (eventId: string, time: number) => firstUnread(items, {eventId, at: time})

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
    expect(firstUnread([], {eventId: '$a', at: 1}).known).toBe(false)
  })
})

describe('who has seen a message', () => {
  const read = (...by: string[]) => ({read_by: by})
  it('shows each person at the last of my messages they have read', () => {
    const items = [at('1', 1, {...mine, ...read('@c:x')}), at('2', 2, {...mine}), at('3', 3, {row: 'state', content: {kind: 'membership'}, ...read('@b:x')}), at('4', 4, mine)]
    expect(seenBy(items)).toEqual(new Map([['$2', ['@b:x']], ['$1', ['@c:x']]]))
  })

  it('leaves out who has written since, and me', () => {
    const items = [at('1', 1, {...mine, ...read('@me:x')}), at('2', 2, {sender: '@b:x', ...read('@b:x')})]
    expect(seenBy(items)).toEqual(new Map())
  })
})

it('takes nobody’s answer by itself for having seen what’s before it', () => {
  const answer = {sender: '@b:x', read_by: ['@b:x'], content: {kind: 'message', msgtype: 'notice', body: 'Away'}}
  expect(seenBy([at('1', 1, {...mine, read_by: []}), at('2', 2, answer)])).toEqual(new Map())
  expect(seenBy([at('1', 1, {...mine, read_by: ['@b:x']}), at('2', 2, {...answer, read_by: []})]), 'who had seen it before').toEqual(new Map([['$1', ['@b:x']]]))
})

describe('what others are told', () => {
  beforeEach(() => localStorage.clear())
  const setUp = () => {
    const [setReadReceipts, setTyping] = [vi.fn(async () => null), vi.fn(async () => null)]
    const {engine} = fakeEngine({account: {setReadReceipts}, messages: {setTyping}, timeline: {}})
    const api = createReading({engine, changed: async () => {}} as unknown as ChatCore, () => ({}) as never, () => undefined, {threadsSince: async () => ({at: 0, isGuess: false}), onThreadRead: () => {}, missedIn: () => null}).inside(() => null)
    return {api, setReadReceipts, setTyping}
  }

  it('is both, until that’s turned off', () => {
    const {api, setReadReceipts} = setUp()
    expect(api.sharing()).toEqual({reading: true, typing: true})
    expect(setReadReceipts).toHaveBeenLastCalledWith({public: true})
  })

  it('says nothing about typing when that’s off, and remembers it', async () => {
    const {api, setTyping} = setUp()
    await api.setTyping('!r:x', true)
    expect(setTyping).toHaveBeenCalledTimes(1)
    await api.share({typing: false})
    await api.setTyping('!r:x', true)
    expect(setTyping).toHaveBeenCalledTimes(1)
    expect(setUp().api.sharing()).toEqual({reading: true, typing: false})
  })

  it('keeps receipts private from the start once turned off', async () => {
    await setUp().api.share({reading: false})
    expect(setUp().setReadReceipts).toHaveBeenLastCalledWith({public: false})
  })

  it('tells the engine also when the choice can’t be kept', async () => {
    const {api, setReadReceipts} = setUp()
    vi.stubGlobal('localStorage', {setItem: () => { throw new Error('full') }})
    expect(await api.share({reading: false}), 'it won’t last').toBe(false)
    vi.unstubAllGlobals()
    expect(setReadReceipts).toHaveBeenLastCalledWith({public: false})
  })

  it('tells nobody how far you’ve read while a choice against it is still on its way to the engine', async () => {
    const asked: PromiseWithResolvers<null>[] = []
    const markRead = vi.fn(async () => null)
    const {engine} = fakeEngine({account: {setReadReceipts: () => (asked.push(Promise.withResolvers()), asked.at(-1)!.promise)}, timeline: {markRead}})
    const room = {items: [at('1', 1)], threadOf: async () => null} as unknown as Timeline
    const api = createReading({engine, changed: async () => {}} as unknown as ChatCore, () => room, () => room, {threadsSince: async () => ({at: 0, isGuess: false}), onThreadRead: () => {}, missedIn: () => null}).inside(() => null)
    const read = api.markRead('!r:x')
    void api.share({reading: false}).catch(() => {})
    asked[0].resolve(null)
    await new Promise(resolve => setTimeout(resolve))
    expect(markRead).not.toHaveBeenCalled()
    asked[1].reject(new Error('it failed'))
    await expect(read).rejects.toThrow('it failed')
    expect(markRead).not.toHaveBeenCalled()
  })

  it('tells nothing when the choice can’t be read', () => {
    localStorage.setItem('achat.sharing', '{broken')
    expect(setUp().api.sharing()).toEqual({reading: false, typing: false})
  })
})

import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import {EngineError} from '@/engine/engine'
import type {ChatCore} from './core'
import {fakeEngine, item} from './engine.testing'
import {forgetMarks} from './keptMarks'
import type {Timeline} from './timeline'
import {createReading, firstUnread, readUpTo, seenBy} from './reading'
import type {Receipts} from './receipts'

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

describe('who has read how far', () => {
  const read = (...by: string[]) => ({read_by: by, read_timestamps: Object.fromEntries(by.map(id => [id, 50]))})
  const [ME, BEA] = ['@me:x', '@b:x']
  const ids = (seen: ReturnType<typeof seenBy>) => Object.fromEntries([...seen].map(([event, all]) => [event, all.map(({id}) => id)]))
  const state = {row: 'state', content: {kind: 'membership'}}
  /** What the engine says once they've sent something else. */
  const guess = (by: string) => ({read_by: [by], read_timestamps: {[by]: 4}})
  /** The receipts that are in there (`read`). */
  const saidIn = (items: ReturnType<typeof item>[]): Receipts => new Map(items.flatMap(({event_id: eventId, read_by: by, read_timestamps: times}) => by.filter(id => times[id] === 50).map(id => [id, [{eventId: eventId!, at: 50, isPlaced: true}]])))
  const told = (eventId: string, time: number | null, id = BEA): Receipts => new Map([[id, [{eventId, at: time, isPlaced: true}]]])
  it('shows each person at the last message they have read, whoever wrote it, and when that was', () => {
    const items = [at('1', 1, {...mine, ...read('@c:x')}), at('2', 2, {sender: '@d:x'}), at('3', 3, {...state, sender: '@d:x', ...read(BEA)}), at('4', 4, mine)]
    expect(seenBy(items, ME, null, saidIn(items))).toEqual(new Map([['$2', [{id: BEA, at: 50}]], ['$1', [{id: '@c:x', at: 50}]]]))
  })

  it('goes by what they said themselves where the engine’s sign has moved on', () => {
    const items = [at('1', 1, mine), at('2', 2, mine), at('3', 3, mine), at('4', 4, {...state, sender: BEA, ...guess(BEA)})]
    expect(seenBy(items, ME, null, saidIn(items))).toEqual(new Map())
    expect(seenBy(items, ME, null, told('$2', 60))).toEqual(new Map([['$2', [{id: BEA, at: 60}]]]))
    expect(seenBy(items, ME, null, told('$4', 60))).toEqual(new Map([['$3', [{id: BEA, at: 60}]]]))
    expect(readUpTo(items, BEA, null, told('$2', 60))).toBe(2)
  })

  it('goes by receipts, and not by what the engine makes of something else that they sent', () => {
    const items = [at('1', 1, mine), at('2', 2, mine), at('3', 3, {...mine, ...read(BEA)})]
    const where = (now: Receipts) => [ids(seenBy(items, ME, null, now)), readUpTo(items, BEA, null, now)]
    expect(where(told('$1', 40))).toEqual([{$1: [BEA]}, 1])
    expect(where(new Map())).toEqual([{}, 0])
    const [one, other] = [...told('$2', 40).get(BEA)!, {eventId: '$1', at: 60, isPlaced: true}]
    for (const both of [[one, other], [other, one]]) expect(where(new Map([[BEA, both]])), 'the one that’s further').toEqual([{$2: [BEA]}, 2])
  })

  it('leaves out whoever wrote that message, also if they’ve written since, and me', () => {
    const items = [at('1', 1, {...mine, ...read(ME)}), at('2', 2, {sender: BEA, ...read(BEA)}), at('3', 3, {sender: BEA, ...read(ME)})]
    expect(seenBy(items, ME, null, saidIn(items))).toEqual(new Map())
    expect(readUpTo(items, BEA, null, saidIn(items)), 'though they have read it').toBe(1)
  })

  it.each([
    ['an answer that a program gives for them', {content: {kind: 'message', msgtype: 'notice', body: 'Away'}}], ['a new name, which reaches all rooms', state], ['what they write in a thread', {thread_root: '$1'}],
    ['a message that’s deleted', {content: {kind: 'redacted'}}],
  ])('takes %s for no sign that they’ve read what’s before it', (_, over) => {
    const items = [at('1', 1, {...mine, read_by: []}), at('2', 2, {sender: BEA, ...guess(BEA), ...over})]
    expect([ids(seenBy(items, ME, null, saidIn(items))), readUpTo(items, BEA, null, saidIn(items))]).toEqual([{}, 0])
    items[0] = at('1', 1, {...mine, ...read(BEA)})
    items[1] = {...items[1], read_by: [], read_timestamps: {}}
    expect([ids(seenBy(items, ME, null, saidIn(items))), readUpTo(items, BEA, null, saidIn(items))], 'who had read it before').toEqual([{$1: [BEA]}, 1])
  })

  const hearted = (...senders: string[]) => ({reactions: [{key: '❤️', senders}]})
  it('counts a reaction for what it’s on and what’s before that', () => {
    const items = [at('1', 1, mine), at('2', 2, {...mine, ...hearted(BEA, ME)}), at('3', 3, mine), at('4', 4, {...state, sender: BEA, ...guess(BEA)})]
    expect(seenBy(items, ME, null, saidIn(items)), 'and nobody knows when').toEqual(new Map([['$2', [{id: BEA, at: null}]]]))
    expect([readUpTo(items, BEA, null, saidIn(items)), readUpTo(items, '@c:x', null, saidIn(items))]).toEqual([2, 0])
    items[2] = at('3', 3, {...mine, ...read(BEA)})
    expect([ids(seenBy(items, ME, null, saidIn(items))), readUpTo(items, BEA, null, saidIn(items))], 'but not for less than what they’ve read').toEqual([{$3: [BEA]}, 3])
  })

  it('counts a reaction to something in a thread there, and not for the room', () => {
    const items = [at('1', 1, mine), at('2', 2, mine), at('3', 3, {...mine, thread_root: '$1', ...hearted(BEA)})]
    expect([ids(seenBy(items, ME, null, saidIn(items))), readUpTo(items, BEA, null, saidIn(items))]).toEqual([{}, 0])
    const thread = [items[0], items[2]]
    expect([ids(seenBy(thread, ME, '$1', saidIn(thread))), readUpTo(thread, BEA, '$1')]).toEqual([{$3: [BEA]}, 3])
  })

  it('counts a reaction to what a program said', () => {
    const items = [at('1', 1, mine), at('2', 2, {sender: '@bot:x', content: {kind: 'message', msgtype: 'notice', body: 'x'}, ...hearted(BEA)})]
    expect([ids(seenBy(items, ME, null, saidIn(items))), readUpTo(items, BEA, null, saidIn(items))]).toEqual([{$2: [BEA]}, 1])
  })

  it('counts what’s written in a thread there', () => {
    const items = [at('1', 1, mine), at('2', 2, {...mine, thread_root: '$1'}), at('3', 3, {sender: BEA, ...guess(BEA), thread_root: '$1'})]
    expect([readUpTo(items, BEA, '$1'), readUpTo(items, BEA, null, saidIn(items))]).toEqual([2, 0])
  })

  it('goes by the last of one’s own messages that’s surely sent', () => {
    const items = [at('1', 1, mine), at('2', 2, {sender: '@c:x', ...read(BEA)}), at('3', 3, mine)]
    expect(readUpTo(items, BEA, null, saidIn(items))).toBe(1)
    const sending = [at('1', 1, mine), at('2', 99, {...mine, ...read(BEA), send_state: {status: 'sent'}})]
    expect(readUpTo(sending, BEA, null, saidIn(sending))).toBe(1)
    const others = [at('1', 1, {sender: '@c:x', ...read(BEA)})]
    expect(readUpTo(others, BEA, null, saidIn(others))).toBe(0)
  })
})

describe('what others are told', () => {
  beforeEach(() => localStorage.clear())
  const setUp = () => {
    const [setReadReceipts, setTyping] = [vi.fn(async () => null), vi.fn(async () => null)]
    const {engine} = fakeEngine({account: {setReadReceipts}, messages: {setTyping}, members: {list: async () => []}, widgets: {sendToDevice: async () => null}, timeline: {}})
    const api = createReading({engine, changed: async () => {}, onDispose: () => {}} as unknown as ChatCore, () => ({}) as never, () => undefined, {threadsSince: async () => ({at: 0, isGuess: false}), onThreadRead: () => {}, isBefore: () => false, missedIn: () => null}).inside(() => null)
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
    const api = createReading({engine, changed: async () => {}, onDispose: () => {}} as unknown as ChatCore, () => room, () => room, {threadsSince: async () => ({at: 0, isGuess: false}), onThreadRead: () => {}, isBefore: () => false, missedIn: () => null}).inside(() => null)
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

describe('telling the server how far threads were read', () => {
  beforeEach(() => {
    localStorage.clear()
    vi.useFakeTimers({toFake: ['Date']})
  })
  afterEach(() => { vi.useRealTimers() })
  const settle = () => new Promise(resolve => setImmediate(resolve))
  const refuse = (code: string, over: object = {}) => async () => { throw new EngineError('timeline.mark_read', JSON.stringify({code, ...over})) }
  const setUp = (userId = '@me:x') => {
    const markRead = vi.fn<(params: {event_id: string}) => Promise<null>>(async () => null)
    const setReadReceipts = vi.fn(async () => null)
    const room = {room_id: '!r:x', state: 'joined'}
    const {engine} = fakeEngine({account: {setReadReceipts}, timeline: {markRead}})
    const reading = createReading({engine, changed: async () => {}, onDispose: () => {}, userId, rooms: () => [room]} as unknown as ChatCore, () => ({}) as never, () => undefined, {threadsSince: async () => ({at: 0, isGuess: false}), onThreadRead: () => {}, isBefore: () => false, missedIn: () => null})
    /** Somebody reads that many threads at once. */
    const read = async (threads = 1) => {
      const mark = reading.marking()
      await Promise.allSettled(Array.from({length: threads}, (_, i) => mark('!r:x', `$thread${i}`, {eventId: `$last${i}`, at: i})))
    }
    const again = async (after = 10_000) => {
      vi.setSystemTime(Date.now() + after)
      reading.tellAgain()
      await settle()
    }
    return {reading, share: reading.inside(() => null).share, markRead, setReadReceipts, read, again, room}
  }

  it('never shares later what was read in private', async () => {
    const {share, markRead, read, again} = setUp()
    await share({reading: false})
    markRead.mockImplementationOnce(refuse('unavailable'))
    await read()
    await share({reading: true})
    await again()
    expect(markRead).toHaveBeenCalledTimes(1)
    await read()
    expect(markRead, 'but what’s read now is').toHaveBeenCalledTimes(2)
  })

  it('tells it later as long as the choice is the same, or has become not to share', async () => {
    const {share, markRead, setReadReceipts, read, again} = setUp()
    markRead.mockImplementationOnce(refuse('unavailable')).mockImplementationOnce(refuse('unavailable'))
    await read()
    await again()
    await share({reading: false})
    await again()
    expect(markRead).toHaveBeenCalledTimes(3)
    expect(setReadReceipts).toHaveBeenLastCalledWith({public: false})
    await again()
    expect(markRead).toHaveBeenCalledTimes(3)
  })

  it('tells what was read in private once nothing is shared again', async () => {
    const {share, markRead, read, again} = setUp()
    await share({reading: false})
    markRead.mockImplementationOnce(refuse('unavailable'))
    await read()
    await share({reading: true})
    await again()
    await share({reading: false})
    await again()
    expect(markRead).toHaveBeenCalledTimes(2)
  })

  it('doesn’t give up what was read in private while it can’t be told anyway', async () => {
    const {share, markRead, setReadReceipts, read, again} = setUp()
    await share({reading: false})
    markRead.mockImplementationOnce(refuse('unavailable'))
    await read()
    setReadReceipts.mockRejectedValue(new Error('it failed'))
    await share({reading: true}).catch(() => {})
    for (let i = 0; i < 10; i++) await again()
    setReadReceipts.mockResolvedValue(null)
    await share({reading: false})
    await again()
    expect(markRead).toHaveBeenCalledTimes(2)
  })

  it('doesn’t go back to an earlier place that waited for a change of the choice', async () => {
    const {reading, share, markRead, setReadReceipts} = setUp()
    await share({reading: true})
    const choices: PromiseWithResolvers<null>[] = []
    setReadReceipts.mockImplementation(() => (choices.push(Promise.withResolvers()), choices.at(-1)!.promise))
    void share({reading: true})
    const earlier = reading.marking()('!r:x', '$thread', {eventId: '$earlier', at: 1})
    void share({reading: false})
    const later = reading.marking()('!r:x', '$thread', {eventId: '$later', at: 2})
    choices.forEach(({resolve}) => resolve(null))
    await Promise.all([earlier, later])
    expect(markRead.mock.calls.map(([{event_id}]) => event_id)).toEqual(['$later'])
  })

  it('goes by the choice at the time when somebody marked it, also if it takes a while to find out what', async () => {
    const {reading, share, markRead} = setUp()
    await share({reading: false})
    const mark = reading.marking()
    await share({reading: true})
    await mark('!r:x', '$thread', {eventId: '$last', at: 1})
    await mark('!r:x', null, {eventId: '$last', at: 1})
    expect(markRead).not.toHaveBeenCalled()
  })

  it('leaves the server alone for as long as it asks, with all of them', async () => {
    const {markRead, read, again} = setUp()
    markRead.mockImplementation(refuse('rate_limited', {retry_after_ms: 60_000}))
    await read(60)
    expect(markRead.mock.calls.length).toBeLessThanOrEqual(3)
    const asked = markRead.mock.calls.length
    for (let i = 0; i < 5; i++) await again()
    expect(markRead).toHaveBeenCalledTimes(asked)
    markRead.mockReset().mockResolvedValue(null)
    await again()
    expect(new Set(markRead.mock.calls.map(([{event_id}]) => event_id)).size).toBe(60)
    expect(markRead).toHaveBeenCalledTimes(60)
  })

  it('tells of a few at once', async () => {
    const {markRead, read} = setUp()
    let [running, most] = [0, 0]
    markRead.mockImplementation(async () => {
      most = Math.max(most, ++running)
      await settle()
      running--
      return null
    })
    await read(20)
    expect([markRead.mock.calls.length, most]).toEqual([20, 3])
  })

  it('leaves out an earlier place that was still waiting when somebody read further', async () => {
    const {reading, markRead, read} = setUp()
    const slow = Promise.withResolvers<null>()
    markRead.mockReturnValue(slow.promise)
    const mark = reading.marking()
    const all = [read(3), ...['$earlier', '$later'].map((eventId, at) => mark('!r:x', '$thread', {eventId, at}))]
    slow.resolve(null)
    await Promise.all(all)
    expect(markRead.mock.calls.map(([{event_id}]) => event_id)).toEqual(['$last0', '$last1', '$last2', '$later'])
  })

  it('gives up its place in line for one that never ends, and tells of that later', async () => {
    vi.useFakeTimers({toFake: ['Date', 'setTimeout', 'clearTimeout']})
    const {reading, markRead, again} = setUp()
    markRead.mockImplementation(() => new Promise(() => {}))
    const mark = reading.marking()
    const all = Promise.allSettled([0, 1, 2, 3].map(i => mark('!r:x', `$thread${i}`, {eventId: `$last${i}`, at: i})))
    await vi.advanceTimersByTimeAsync(20_000)
    expect(markRead).toHaveBeenCalledTimes(3)
    markRead.mockReset().mockResolvedValue(null)
    await vi.advanceTimersByTimeAsync(15_000)
    expect(markRead.mock.calls.map(([{event_id}]) => event_id)).toEqual(['$last3'])
    expect((await all).map(({status}) => status)).toEqual(['rejected', 'rejected', 'rejected', 'fulfilled'])
    await again()
    expect(markRead.mock.calls.map(([{event_id}]) => event_id)).toEqual(['$last3', '$last0', '$last1', '$last2'])
  })

  it('goes on with one that has often taken too long', async () => {
    vi.useFakeTimers({toFake: ['Date', 'setTimeout', 'clearTimeout']})
    const {reading, markRead, again} = setUp()
    markRead.mockImplementation(() => new Promise(() => {}))
    reading.marking()('!r:x', '$thread', {eventId: '$last', at: 1}).catch(() => {})
    for (let i = 0; i < 10; i++) {
      await vi.advanceTimersByTimeAsync(30_000)
      await again()
    }
    expect(markRead).toHaveBeenCalledTimes(11)
  })

  it('tries again also after another failure, but not forever', async () => {
    const {markRead, read, again} = setUp()
    markRead.mockImplementation(refuse('failed'))
    await read()
    for (let i = 0; i < 20; i++) await again()
    expect(markRead).toHaveBeenCalledTimes(5)
  })

  it('doesn’t tell of an earlier place once a later one was read, here or elsewhere', async () => {
    const {reading, markRead, read, again} = setUp()
    markRead.mockImplementation(refuse('unavailable'))
    await read()
    await reading.marking()('!r:x', '$thread0', {eventId: '$later', at: 9}).catch(() => {})
    markRead.mockReset().mockResolvedValue(null)
    await again()
    expect(markRead.mock.calls.map(([{event_id}]) => event_id)).toEqual(['$later'])
    markRead.mockReset().mockImplementation(refuse('unavailable'))
    await read()
    reading.wasHeard('!r:x', '$thread0')
    await again()
    expect(markRead).toHaveBeenCalledTimes(1)
  })

  it('recovers when the engine once didn’t take the choice', async () => {
    const {share, markRead, setReadReceipts, read, again} = setUp()
    setReadReceipts.mockRejectedValueOnce(new Error('busy'))
    await expect(share({reading: false})).rejects.toThrow('busy')
    setReadReceipts.mockRejectedValueOnce(new Error('busy'))
    await read()
    expect(markRead, 'or it could be shared').not.toHaveBeenCalled()
    await again()
    expect(setReadReceipts).toHaveBeenLastCalledWith({public: false})
    expect(markRead).toHaveBeenCalledTimes(1)
  })

  describe('after achat was closed', () => {
    const hangs = () => new Promise<null>(() => {})
    const left = () => Object.keys(localStorage).filter(key => key.startsWith('achat.mark '))
    /** Somebody reads two threads, and achat is closed before the server has said anything. */
    const closed = () => {
      const {reading, markRead} = setUp()
      markRead.mockImplementation(hangs)
      const mark = reading.marking()
      for (const i of [0, 1]) void mark('!r:x', `$thread${i}`, {eventId: `$last${i}`, at: i})
    }

    it('counts them as read from the start, and tells of them', async () => {
      closed()
      const {reading, markRead, again} = setUp()
      expect(reading.readHere('!r:x', '$thread1')).toMatchObject({eventId: '$last1', at: 1})
      expect(markRead).not.toHaveBeenCalled()
      await again()
      expect(markRead.mock.calls).toEqual([0, 1].map(i => [{room_id: '!r:x', event_id: `$last${i}`, thread_root: `$thread${i}`}]))
      const next = setUp()
      await next.again()
      expect(next.markRead, 'once is enough').not.toHaveBeenCalled()
    })

    it('still knows what the server was told, which may pass on only that the room was read, until it’s heard of', async () => {
      await setUp().read()
      const {reading} = setUp()
      expect(reading.readHere('!r:x', '$thread0')).toMatchObject({eventId: '$last0', told: 'yes'})
      reading.wasHeard('!r:x', '$thread0')
      expect(left()).toEqual([])
      expect(setUp().reading.readHere('!r:x', '$thread0')).toBeUndefined()
    })

    it('never shares then what was read in private', async () => {
      await setUp().share({reading: false})
      closed()
      const {share} = setUp()
      await share({reading: true})
      const {reading, markRead, again, share: shareAgain} = setUp()
      await again()
      expect(markRead).not.toHaveBeenCalled()
      expect(reading.readHere('!r:x', '$thread0'), 'though it’s still read here').toBeDefined()
      await shareAgain({reading: false})
      const later = setUp()
      await later.again()
      expect(later.markRead, 'and can be told once that’s the choice again').toHaveBeenCalledTimes(2)
    })

    it('goes by the last place that was read', async () => {
      closed()
      const {reading, markRead} = setUp()
      markRead.mockImplementation(hangs)
      void reading.marking()('!r:x', '$thread0', {eventId: '$further', at: 9})
      expect(setUp().reading.readHere('!r:x', '$thread0')).toMatchObject({eventId: '$further', at: 9})
    })

    it('leaves the newer one be when the server hears of the older', async () => {
      const {reading, markRead} = setUp()
      const older = Promise.withResolvers<null>()
      markRead.mockReturnValueOnce(older.promise).mockImplementation(hangs)
      const mark = reading.marking()
      const first = mark('!r:x', '$thread', {eventId: '$older', at: 1})
      await settle()
      void mark('!r:x', '$thread', {eventId: '$newer', at: 2})
      older.resolve(null)
      await first
      expect(setUp().reading.readHere('!r:x', '$thread')).toMatchObject({eventId: '$newer'})
    })

    it('forgets one that was read further elsewhere, and one that never works', async () => {
      closed()
      const {reading, markRead, again} = setUp()
      reading.wasHeard('!r:x', '$thread0')
      expect(left()).toHaveLength(1)
      markRead.mockImplementation(refuse('denied'))
      for (let i = 0; i < 5; i++) await again()
      expect(left()).toEqual([])
    })

    it('knows only those of whoever is signed in, and only what makes sense', async () => {
      closed()
      const other = setUp('@other:x')
      expect(other.reading.readHere('!r:x', '$thread0')).toBeUndefined()
      await other.again()
      expect(other.markRead).not.toHaveBeenCalled()
      const [one] = left()
      for (const odd of ['{broken', 'null', '{"eventId":5,"at":1,"isPrivate":false}', '{"eventId":"$x","at":"1","isPrivate":false}', '{"eventId":"$x","at":1}']) {
        localStorage.setItem(one, odd)
        localStorage.setItem('achat.mark nonsense', odd)
        expect(setUp().reading.readHere('!r:x', '$thread0'), odd).toBeUndefined()
      }
      await forgetMarks()
      expect(left()).toEqual([])
    })

    it('forgets what was read in private once it was read further, or somebody has left the room', async () => {
      await setUp().share({reading: false})
      closed()
      await setUp().share({reading: true})
      const {reading, markRead, again} = setUp()
      reading.wasHeard('!r:x', '$thread1')
      await again()
      expect(left()).toEqual([expect.stringContaining('$thread0')])
      const next = setUp()
      next.room.state = 'left'
      await next.again()
      expect(left()).toEqual([])
      expect([markRead, next.markRead].flatMap(({mock}) => mock.calls)).toEqual([])
    })

    it('drops what was told, too, once somebody has left the room', async () => {
      await setUp().read()
      const {room, again} = setUp()
      room.state = 'left'
      await again()
      expect(left()).toEqual([])
    })

    it('tells what was read in private before and is shared now, whatever becomes of the first telling', async () => {
      const first = setUp()
      await first.share({reading: false})
      const slow = Promise.withResolvers<null>()
      first.markRead.mockReturnValueOnce(slow.promise).mockImplementation(refuse('unavailable'))
      const inPrivate = first.reading.marking()('!r:x', '$thread', {eventId: '$last', at: 1})
      await settle()
      await first.share({reading: true})
      await first.reading.marking()('!r:x', '$thread', {eventId: '$last', at: 1}).catch(() => {})
      slow.resolve(null)
      await inPrivate
      const {markRead, again} = setUp()
      await again()
      expect(markRead).toHaveBeenCalledTimes(1)
    })

    it('leaves what another tab has kept since', async () => {
      const old = setUp()
      const slow = Promise.withResolvers<null>()
      old.markRead.mockReturnValue(slow.promise)
      const telling = old.reading.marking()('!r:x', '$thread', {eventId: '$earlier', at: 1})
      await settle()
      const fresh = setUp()
      fresh.markRead.mockImplementation(hangs)
      void fresh.reading.marking()('!r:x', '$thread', {eventId: '$further', at: 2})
      slow.resolve(null)
      await telling
      expect(setUp().reading.readHere('!r:x', '$thread')).toMatchObject({eventId: '$further'})
    })

    it('doesn’t trust a time that’s far ahead, also of one kept before', async () => {
      vi.setSystemTime(100_000_000)
      const hour = 3_600_000
      const {reading, markRead} = setUp()
      markRead.mockImplementation(hangs)
      const mark = reading.marking()
      void mark('!r:x', '$ahead', {eventId: '$x', at: 100_000_000 + hour})
      void mark('!r:x', '$fine', {eventId: '$y', at: 100_000_000 + 60_000})
      const timesIn = ({reading: {readHere}}: ReturnType<typeof setUp>) => ['$ahead', '$fine'].map(threadId => readHere('!r:x', threadId)?.at)
      expect(timesIn({reading} as ReturnType<typeof setUp>)).toEqual([100_000_000, 100_060_000])
      const [key] = left().filter(name => name.includes('$ahead'))
      localStorage.setItem(key, JSON.stringify({eventId: '$x', at: 100_000_000 + hour, isPrivate: false}))
      expect(timesIn(setUp())).toEqual([100_000_000, 100_060_000])
    })

    it('still tells the server when the device has no room left', async () => {
      const {read, markRead} = setUp()
      const full = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('full') })
      vi.spyOn(console, 'warn').mockImplementation(() => {})
      await read()
      expect(markRead).toHaveBeenCalledTimes(1)
      full.mockRestore()
    })
  })
})

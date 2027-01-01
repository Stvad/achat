import {afterEach, describe, expect, it, vi} from 'vitest'
import {EngineError} from '@/engine/engine'
import {fakeEngine, item, refusal as refusedWith} from './engine.testing'
import {openTimeline} from './timeline'

afterEach(() => { vi.useRealTimers() })

it('keeps changes that arrive before the answer naming their subscription, and only its own', async () => {
  const {engine, emit} = fakeEngine({timeline: {subscribe: async () => ({subscription: 7, items: [item('a')], aggregations: []})}})
  const timeline = openTimeline(engine, '!r:x', async () => {})
  emit({type: 'timeline_diff', subscription: 7, diffs: [{op: 'push_back', value: item('b')}]})
  emit({type: 'timeline_diff', subscription: 8, diffs: [{op: 'clear'}]})
  await timeline.opened
  emit({type: 'timeline_diff', subscription: 7, diffs: [{op: 'push_back', value: item('c')}]})
  expect(timeline.items.map(({id}) => id)).toEqual(['a', 'b', 'c'])
})

it('has loaded a page only once its messages are there, even when the answer comes first', async () => {
  const {engine, emit} = fakeEngine({timeline: {
    subscribe: async () => ({subscription: 7, items: [item('b')]}),
    paginate: async () => ({reached_end: false, added: true}),
  }})
  const timeline = openTimeline(engine, '!r:x', async () => {})
  const loaded = vi.fn()
  const loading = timeline.loadOlder().then(loaded)
  await new Promise(resolve => setTimeout(resolve))
  expect(loaded).not.toHaveBeenCalled()
  emit({type: 'timeline_diff', subscription: 7, diffs: [{op: 'push_front', value: item('a')}]})
  await loading
  expect(timeline.items).toHaveLength(2)
})

it('doesn’t take a new message for the page it waits for', async () => {
  const answer = Promise.withResolvers<object>()
  const {engine, emit} = fakeEngine({timeline: {subscribe: async () => ({subscription: 7, items: [item('b')]}), paginate: () => answer.promise}})
  const timeline = openTimeline(engine, '!r:x', async () => {})
  const loaded = vi.fn()
  const loading = timeline.loadOlder().then(loaded)
  await timeline.opened
  const say = (id: string) => emit({type: 'timeline_diff', subscription: 7, diffs: [{op: 'push_back', value: item(id)}]})
  say('c')
  answer.resolve({reached_end: false, added: true})
  await new Promise(resolve => setTimeout(resolve))
  say('d')
  await new Promise(resolve => setTimeout(resolve))
  expect(loaded).not.toHaveBeenCalled()
  emit({type: 'timeline_diff', subscription: 7, diffs: [{op: 'push_front', value: item('a')}]})
  await loading
})

it('loads one page at a time, whoever asks', async () => {
  const paginate = vi.fn(async () => ({reached_end: false, added: false}))
  const {engine} = fakeEngine({timeline: {subscribe: async () => ({subscription: 7, items: []}), paginate}})
  const timeline = openTimeline(engine, '!r:x', async () => {})
  await Promise.all([timeline.loadOlder(), timeline.loadOlder()])
  expect(paginate).toHaveBeenCalledTimes(1)
  await timeline.loadOlder()
  expect(paginate).toHaveBeenCalledTimes(2)
})

it('knows when a gap in syncing makes older messages exist again', async () => {
  const {engine, emit} = fakeEngine({timeline: {
    subscribe: async () => ({subscription: 7, items: [], aggregations: []}),
    paginate: async () => ({reached_end: true}),
  }})
  const timeline = openTimeline(engine, '!r:x', async () => {})
  await timeline.loadOlder()
  expect(timeline.reachedStart).toBe(true)
  emit({type: 'timeline_pagination', subscription: 7, reached_start: false})
  expect(timeline.reachedStart).toBe(false)
  await timeline.loadOlder()
  emit({type: 'timeline_diff', subscription: 7, diffs: [{op: 'clear'}, {op: 'append', values: [item('z')]}]})
  expect(timeline.reachedStart, 'before the engine says so').toBe(false)
})

describe('a room whose list starts over', () => {
  /** One whose name begins with “my” is this person's own. */
  const one = (id: string) => item(id, {is_own: id.startsWith('my')})
  const open = async (...ids: string[]) => {
    const {engine, emit} = fakeEngine({timeline: {subscribe: async () => ({subscription: 7, items: ids.map(one)})}})
    const wasBehind: boolean[] = []
    const timeline = openTimeline(engine, '!r:x', async () => { wasBehind.push(timeline.isBehind) })
    await timeline.opened
    wasBehind.length = 0
    return {timeline, wasBehind, change: (...diffs: object[]) => emit({type: 'timeline_diff', subscription: 7, diffs})}
  }
  const start = {op: 'clear'}
  const bring = (...ids: string[]) => ({op: 'append', values: ids.map(one)})

  it('may have left some out, until somebody has heard whether it did', async () => {
    const {timeline, wasBehind, change} = await open('a', 'b')
    expect([timeline.isBehind, await timeline.whole()]).toEqual([false, false])
    change(start, bring('y', 'z'))
    expect(wasBehind).toEqual([true])
    expect([await timeline.whole(), timeline.isBehind]).toEqual([true, false])
  })

  it('can’t have left any out if there were none', async () => {
    const {timeline, change} = await open()
    change(start, bring('y', 'z'))
    expect([timeline.isBehind, await timeline.whole()]).toEqual([false, false])
  })

  it('isn’t behind if that’s only what’s around a message', async () => {
    const {engine, emit} = fakeEngine({timeline: {subscribe: async () => ({subscription: 7, items: [one('a')]})}})
    const timeline = openTimeline(engine, '!r:x', async () => {}, null, {centre: 'a'})
    await timeline.opened
    emit({type: 'timeline_diff', subscription: 7, diffs: [start, bring('y')]})
    expect([timeline.isBehind, await timeline.whole()]).toEqual([false, false])
  })

  it('has left none out if there’s nothing new', async () => {
    const {timeline, change} = await open('a', 'b')
    change(start, bring('b'))
    expect([await timeline.whole(), timeline.isBehind]).toEqual([false, false])
  })

  it('may have left some out if there’s only one’s own, which can be here before what others wrote', async () => {
    const {timeline, change} = await open('a', 'my answer')
    change(start, bring('my answer'))
    expect(await timeline.whole()).toBe(true)
  })

  it('says so only once there’s something in it', async () => {
    const {timeline, change} = await open('a', 'b')
    change(start)
    const [answered, whole] = [vi.fn(), timeline.whole()]
    void whole.then(answered)
    await new Promise(resolve => setTimeout(resolve))
    expect([answered.mock.calls.length, timeline.isBehind]).toEqual([0, true])
    change(bring('y', 'z'))
    expect(await whole).toBe(true)
  })

  it('has left some out also if it starts over twice before anybody asks', async () => {
    const {timeline, change} = await open('a', 'b')
    change(start, bring('y'))
    change(start, bring('y', 'z'))
    expect(await timeline.whole()).toBe(true)
  })

  it('has left some out also if one’s own was there just before, or is all that’s there at first', async () => {
    const {timeline, change} = await open('a', 'b', 'my answer')
    change(start, bring('my answer'))
    change({op: 'push_front', value: one('z')})
    expect(await timeline.whole()).toBe(true)
  })

  it('has left none out if only one’s own was there, and still is', async () => {
    const {timeline, change} = await open('a', 'my question')
    change(start, bring('a', 'my question'))
    expect(await timeline.whole()).toBe(false)
  })

  it('has left some out also if an older page has brought them before anybody asks', async () => {
    const {timeline, change} = await open('a', 'b')
    change(start, bring('y', 'z'))
    change(...['x', 'b', 'a'].map(id => ({op: 'push_front', value: one(id)})))
    expect(await timeline.whole()).toBe(true)
  })

  it('has left some out if the newest are all reactions, and an older page brings what was missed with some from before', async () => {
    const {timeline, change} = await open('a', 'b')
    change(start)
    const whole = timeline.whole()
    change(bring('b', 'c', 'd'))
    expect(await whole).toBe(true)
  })

  it('tells everybody who asks, and nobody before it was seen to be behind', async () => {
    const {timeline, wasBehind, change} = await open('a', 'b')
    change(start, bring('y', 'z'))
    const both = Promise.all([timeline.whole(), timeline.whole()])
    expect(timeline.isBehind).toBe(true)
    expect(await both).toEqual([true, true])
    expect(wasBehind).toEqual([true, true, false])
  })

  it('fails to say when it’s closed before', async () => {
    const {timeline, change} = await open('a')
    change(start)
    const whole = timeline.whole()
    timeline.close()
    await expect(whole).rejects.toThrow('closed')
  })
})

it.each(['before its answer', 'after its answer, before its messages'])('goes by the list as it is when that starts over while a page is on its way: %s', async when => {
  const answer = Promise.withResolvers<object>()
  const {engine, emit} = fakeEngine({timeline: {subscribe: async () => ({subscription: 7, items: [item('b')]}), paginate: () => answer.promise}})
  const timeline = openTimeline(engine, '!r:x', async () => {})
  const loading = timeline.loadOlder()
  await timeline.opened
  const startOver = () => emit({type: 'timeline_diff', subscription: 7, diffs: [{op: 'clear'}, {op: 'append', values: [item('z')]}]})
  if (when === 'before its answer') startOver()
  answer.resolve({reached_end: true, added: when !== 'before its answer'})
  await new Promise(resolve => setTimeout(resolve))
  if (when !== 'before its answer') startOver()
  await loading
  expect(timeline.reachedStart, 'there’s more before the newest ones').toBe(false)
})

it('stays at the start when an answer from before it was reached comes late', async () => {
  const answer = Promise.withResolvers<object>()
  const {engine, emit} = fakeEngine({timeline: {subscribe: async () => ({subscription: 7, items: [item('b')]}), paginate: () => answer.promise}})
  const timeline = openTimeline(engine, '!r:x', async () => {})
  const loading = timeline.loadOlder()
  await timeline.opened
  emit({type: 'timeline_pagination', subscription: 7, reached_start: true}) // the engine also pages by itself
  answer.resolve({reached_end: false, added: false})
  await loading
  expect(timeline.reachedStart).toBe(true)
})

it('stops listening and lets go of the subscription when closed', async () => {
  const unsubscribe = vi.fn(async () => null)
  const {engine, listeners} = fakeEngine({timeline: {subscribe: async () => ({subscription: 7, items: []}), unsubscribe}})
  const timeline = openTimeline(engine, '!r:x', async () => {})
  timeline.close()
  await timeline.opened
  await vi.waitFor(() => expect(unsubscribe).toHaveBeenCalledWith({subscription: 7}))
  expect(listeners.size).toBe(0)
})

/** A timeline whose first requests for a page fail for these reasons, one after another. */
const failing = (...reasons: object[]) => {
  const changed = vi.fn(async () => {})
  vi.useFakeTimers()
  const paginate = vi.fn(async () => {
    const reason = reasons.shift()
    if (reason) throw new EngineError('timeline.paginate', JSON.stringify(reason))
    return {reached_end: true, added: false}
  })
  const {engine, emit} = fakeEngine({timeline: {subscribe: async () => ({subscription: 7, items: []}), unsubscribe: async () => null, paginate}})
  return {paginate, changed, emit, timeline: openTimeline(engine, '!r:x', changed)}
}
const refusal = (retry_after_ms: number | null) => ({code: 'rate_limited', retry_after_ms})

it('asks a server that refuses again as soon as it said, not sooner', async () => {
  const {paginate, timeline} = failing(refusal(700), refusal(300))
  const loading = timeline.loadOlder()
  await vi.advanceTimersByTimeAsync(699)
  expect(paginate).toHaveBeenCalledTimes(1)
  await vi.advanceTimersByTimeAsync(1)
  expect(paginate).toHaveBeenCalledTimes(2)
  await vi.advanceTimersByTimeAsync(300)
  await loading
  expect(paginate).toHaveBeenCalledTimes(3)
  expect(timeline.reachedStart).toBe(true)
})

it('waits longer each time when a server that refuses doesn’t say how long, or says not at all', async () => {
  const {paginate, timeline} = failing(refusal(null), refusal(0), refusal(null))
  const loading = timeline.loadOlder()
  await vi.advanceTimersByTimeAsync(499)
  expect(paginate).toHaveBeenCalledTimes(1)
  await vi.advanceTimersByTimeAsync(1)
  expect(paginate).toHaveBeenCalledTimes(2)
  await vi.advanceTimersByTimeAsync(999)
  expect(paginate).toHaveBeenCalledTimes(2)
  await vi.advanceTimersByTimeAsync(1 + 2000)
  await loading
  expect(paginate).toHaveBeenCalledTimes(4)
})

it.each([
  ['any other failure', [{code: 'unavailable'}], 1],
  ['a wait too long for someone to look at “Loading…”', [refusal(60_000)], 1],
  ['too many refusals in a row', Array.from({length: 20}, () => refusal(100)), 6],
])('leaves %s to whoever asked', async (_, reasons, tries) => {
  const {paginate, timeline} = failing(...reasons)
  const failed = expect(timeline.loadOlder()).rejects.toThrow()
  await vi.advanceTimersByTimeAsync(120_000)
  await failed
  expect(paginate).toHaveBeenCalledTimes(tries)
})

it('leaves a server alone also when it says how long only at the last try', async () => {
  const {paginate, timeline} = failing(...Array.from({length: 5}, () => refusal(100)), refusal(60_000))
  const failed = expect(timeline.loadOlder()).rejects.toThrow()
  await vi.advanceTimersByTimeAsync(500)
  await failed
  await expect(timeline.loadOlder()).rejects.toThrow('rate_limited')
  expect(paginate).toHaveBeenCalledTimes(6)
})

it('asks no more once it’s closed', async () => {
  const {paginate, timeline} = failing(refusal(700))
  const failed = expect(timeline.loadOlder()).rejects.toThrow()
  await vi.advanceTimersByTimeAsync(100)
  timeline.close()
  await vi.advanceTimersByTimeAsync(5000)
  await failed
  expect(paginate).toHaveBeenCalledTimes(1)
})

it('asks for nothing when it’s closed before it has opened', async () => {
  const {paginate, timeline} = failing()
  const failed = expect(timeline.loadOlder()).rejects.toThrow()
  timeline.close()
  await failed
  expect(paginate).not.toHaveBeenCalled()
})

it('says that a page is held up while the server refuses it, and tells whoever listens', async () => {
  const {timeline, changed} = failing(refusal(700), {code: 'unavailable'})
  const failed = expect(timeline.loadOlder()).rejects.toThrow()
  expect(timeline.isHeldUp).toBe(false)
  await vi.advanceTimersByTimeAsync(1)
  expect(timeline.isHeldUp).toBe(true)
  expect(changed).toHaveBeenCalledTimes(2) // opened, held up
  await vi.advanceTimersByTimeAsync(700)
  await failed
  expect(timeline.isHeldUp).toBe(false)
  expect(changed).toHaveBeenCalledTimes(3)
})

it('waits for the page to show, also when something else came while the server refused', async () => {
  const {timeline, paginate, emit} = failing(refusal(700))
  const loaded = vi.fn()
  const loading = timeline.loadOlder().then(loaded)
  await vi.advanceTimersByTimeAsync(1)
  emit({type: 'timeline_diff', subscription: 7, diffs: [{op: 'push_back', value: item('new')}]})
  paginate.mockResolvedValue({reached_end: false, added: true})
  await vi.advanceTimersByTimeAsync(700)
  expect(loaded).not.toHaveBeenCalled()
  emit({type: 'timeline_diff', subscription: 7, diffs: [{op: 'push_front', value: item('old')}]})
  await loading
})

describe('a thread', () => {
  const done = {added_reply: null, complete: true}
  /** `answers` are those to its requests for what's missing. */
  const open = (...answers: (() => Promise<object>)[]) => {
    const refreshThread = vi.fn(async () => (await answers.shift()?.()) ?? done)
    const paginate = vi.fn(async () => ({reached_end: false, added: false}))
    const {engine, emit} = fakeEngine({timeline: {subscribe: async () => ({subscription: 7, items: [item('a')]}), unsubscribe: async () => null, refreshThread, paginate}})
    const changed = vi.fn(async () => {})
    return {refreshThread, paginate, emit, changed, timeline: openTimeline(engine, '!r:x', changed, '$root')}
  }
  const fail = async () => { throw new Error('no connection') }
  const soon = () => new Promise(resolve => setTimeout(resolve))

  it('asks for what a sync left out when it opens, and a room doesn’t', async () => {
    const {refreshThread, timeline} = open()
    expect(timeline.isBehind).toBe(true)
    await timeline.caughtUp()
    expect(timeline.isBehind).toBe(false)
    expect(refreshThread).toHaveBeenCalledExactlyOnceWith({room_id: '!r:x', root_event_id: '$root', count: 100})
    const {engine} = fakeEngine({timeline: {subscribe: async () => ({subscription: 7, items: []}), refreshThread}})
    const room = openTimeline(engine, '!r:x', async () => {})
    room.catchUp()
    expect(room.isBehind).toBe(false)
    await room.caughtUp()
    expect(refreshThread).toHaveBeenCalledTimes(1)
  })

  it('has caught up only once what was missing shows, whatever else changes before', async () => {
    const {timeline, emit} = open(async () => ({added_reply: '$c', complete: true}))
    const caughtUp = vi.fn()
    const catching = timeline.caughtUp().then(caughtUp)
    for (const id of ['b', 'c']) {
      await soon()
      expect(caughtUp).not.toHaveBeenCalled()
      emit({type: 'timeline_diff', subscription: 7, diffs: [{op: 'push_back', value: item(id)}]})
    }
    await catching
  })

  it('goes on until nothing is missing in between', async () => {
    const {timeline, refreshThread, paginate} = open(async () => ({added_reply: '$a', complete: false}), async () => ({added_reply: '$a', complete: false}))
    await timeline.caughtUp()
    expect([refreshThread, paginate].map(({mock}) => mock.calls.length)).toEqual([3, 2])
    expect(timeline.isBehind).toBe(false)
  })

  it('stays at the start while it fills a gap further down', async () => {
    const incomplete = async () => ({added_reply: null, complete: false})
    const {timeline, paginate} = open(incomplete, incomplete)
    paginate.mockResolvedValueOnce({reached_end: true, added: false})
    await timeline.caughtUp()
    expect(paginate).toHaveBeenCalledTimes(2)
    expect(timeline.reachedStart).toBe(true)
  })

  it('asks just once more after an answer that’s on its way, however often it’s told to', async () => {
    const first = Promise.withResolvers<object>()
    const {timeline, refreshThread} = open(() => first.promise)
    await timeline.opened
    for (let i = 0; i < 10; i++) timeline.catchUp()
    await soon()
    expect(refreshThread).toHaveBeenCalledTimes(1)
    first.resolve(done)
    await timeline.caughtUp()
    expect(refreshThread).toHaveBeenCalledTimes(2)
    expect(timeline.isBehind).toBe(false)
  })

  it('tries again by itself after a failure, less and less often, and stops when it’s closed', async () => {
    vi.useFakeTimers()
    const {timeline, refreshThread} = open(fail, fail, fail, fail, fail, fail, fail)
    await timeline.caughtUp()
    expect(timeline.isBehind).toBe(true)
    for (const [i, pause] of [5000, 10_000, 20_000, 40_000, 60_000].entries()) {
      await vi.advanceTimersByTimeAsync(pause - 1)
      expect(refreshThread).toHaveBeenCalledTimes(i + 1)
      await vi.advanceTimersByTimeAsync(1)
      expect(refreshThread).toHaveBeenCalledTimes(i + 2)
    }
    timeline.close()
    await vi.advanceTimersByTimeAsync(200_000)
    expect(refreshThread).toHaveBeenCalledTimes(6)
  })

  it('says once it’s whole again whether anything was missing, however long that takes', async () => {
    vi.useFakeTimers()
    const {timeline} = open(fail, async () => ({added_reply: '$a', complete: true}), async () => done)
    const whole = vi.fn()
    void timeline.whole().then(whole)
    await vi.advanceTimersByTimeAsync(4999)
    expect(whole).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(whole).toHaveBeenCalledExactlyOnceWith(true)
    timeline.catchUp()
    expect(await timeline.whole(), 'only what was missing since').toBe(false)
  })

  it('says that something was missing also when that came with an older page, after a reply had arrived meanwhile', async () => {
    const {timeline, paginate, emit} = open(async () => ({added_reply: null, complete: false}))
    paginate.mockImplementation(async () => {
      emit({type: 'timeline_diff', subscription: 7, diffs: [{op: 'insert', index: 1, value: item('missed')}]})
      return {reached_end: false, added: true}
    })
    expect(await timeline.whole()).toBe(true)
  })

  it('says so also when a receipt arrives between the page’s answer and its messages', async () => {
    const complete = Promise.withResolvers<object>()
    const {timeline, paginate, refreshThread, emit} = open(async () => ({added_reply: null, complete: false}), () => complete.promise)
    paginate.mockImplementation(async () => ({reached_end: false, added: true}))
    await vi.waitFor(() => expect(paginate).toHaveBeenCalled())
    await soon()
    emit({type: 'timeline_diff', subscription: 7, diffs: [{op: 'set', index: 0, value: item('a', {read_by: ['@c:x']})}]})
    await vi.waitFor(() => expect(refreshThread).toHaveBeenCalledTimes(2))
    emit({type: 'timeline_diff', subscription: 7, diffs: [{op: 'insert', index: 1, value: item('missed')}]})
    complete.resolve({added_reply: null, complete: true})
    expect(await timeline.whole()).toBe(true)
  })

  it('asks once more when a page came during the answer, because its messages can still be on their way', async () => {
    const [first, second] = [Promise.withResolvers<object>(), Promise.withResolvers<object>()]
    const {timeline, paginate, refreshThread, emit} = open(() => first.promise, () => second.promise)
    paginate.mockImplementation(async () => ({reached_end: false, added: true}))
    await vi.waitFor(() => expect(refreshThread).toHaveBeenCalled())
    const loading = timeline.loadOlder()
    await soon()
    emit({type: 'timeline_diff', subscription: 7, diffs: [{op: 'set', index: 0, value: item('a', {read_by: ['@c:x']})}]})
    await loading
    first.resolve({added_reply: null, complete: true})
    await vi.waitFor(() => expect(refreshThread).toHaveBeenCalledTimes(2))
    expect(timeline.isBehind).toBe(true)
    emit({type: 'timeline_diff', subscription: 7, diffs: [{op: 'insert', index: 1, value: item('missed')}]})
    second.resolve({added_reply: null, complete: true})
    expect(await timeline.whole()).toBe(true)
  })

  it('doesn’t take what came before it fell behind for something that was missing', async () => {
    const {timeline, emit} = open()
    await timeline.whole()
    await timeline.loadOlder()
    emit({type: 'timeline_diff', subscription: 7, diffs: [{op: 'push_back', value: item('b')}]})
    timeline.catchUp()
    expect(await timeline.whole()).toBe(false)
  })

  it.each([true, false])('says so also when somebody else’s page brought it, there before the answer: %s', async isThere => {
    const refreshed = Promise.withResolvers<object>()
    const {timeline, paginate, emit} = open(() => refreshed.promise)
    paginate.mockImplementation(async () => ({reached_end: false, added: true}))
    const arrive = () => emit({type: 'timeline_diff', subscription: 7, diffs: [{op: 'insert', index: 1, value: item('missed')}]})
    const loading = timeline.loadOlder()
    await vi.waitFor(() => expect(paginate).toHaveBeenCalled())
    if (isThere) arrive()
    refreshed.resolve({added_reply: null, complete: true})
    await new Promise(resolve => setTimeout(resolve))
    if (!isThere) arrive()
    await loading
    expect(await timeline.whole()).toBe(true)
  })

  it('doesn’t take your own replies for something that was missing', async () => {
    const {timeline, paginate, emit} = open(async () => ({added_reply: null, complete: false}))
    paginate.mockImplementation(async () => {
      emit({type: 'timeline_diff', subscription: 7, diffs: [{op: 'push_back', value: item('mine', {is_own: true})}]})
      return {reached_end: false, added: true}
    })
    expect(await timeline.whole()).toBe(false)
  })

  it.each(['can’t be opened', 'is closed'])('keeps nobody waiting for it to be whole once it %s, and doesn’t say that it is', async how => {
    const {engine} = fakeEngine({timeline: {subscribe: how === 'is closed' ? async () => ({subscription: 7, items: []}) : fail, unsubscribe: async () => null, refreshThread: () => new Promise(() => {})}})
    const timeline = openTimeline(engine, '!r:x', async () => {}, '$root')
    const whole = timeline.whole()
    if (how === 'is closed') timeline.close()
    await expect(whole).rejects.toThrow('closed')
  })

  it('doesn’t go on with the next page after it’s closed', async () => {
    const answer = Promise.withResolvers<object>()
    const {timeline, paginate, refreshThread} = open(() => answer.promise)
    await vi.waitFor(() => expect(refreshThread).toHaveBeenCalled())
    timeline.close()
    answer.resolve({added_reply: null, complete: false})
    await timeline.caughtUp()
    expect(paginate).not.toHaveBeenCalled()
  })

  it('doesn’t repeat a request either while the server wants to be left alone', async () => {
    vi.useFakeTimers()
    const refuse = (ms: number) => async () => { throw new EngineError('timeline', JSON.stringify(refusal(ms))) }
    const {timeline, refreshThread, paginate} = open(refuse(500))
    await vi.advanceTimersByTimeAsync(0)
    paginate.mockImplementationOnce(refuse(60_000))
    await expect(timeline.loadOlder()).rejects.toThrow()
    await vi.advanceTimersByTimeAsync(59_999)
    expect(refreshThread).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1)
    expect(refreshThread).toHaveBeenCalledTimes(2)
  })

  it('goes by the longest that the server said, not the last', async () => {
    vi.useFakeTimers()
    const refuse = (ms: number) => { throw new EngineError('timeline', JSON.stringify(refusal(ms))) }
    const page = Promise.withResolvers<void>()
    const {timeline, refreshThread, paginate} = open(async () => refuse(60_000))
    paginate.mockImplementationOnce(() => page.promise.then(() => refuse(20_000)))
    const failed = expect(timeline.loadOlder()).rejects.toThrow()
    await timeline.caughtUp()
    page.resolve()
    await failed
    timeline.catchUp()
    await vi.advanceTimersByTimeAsync(59_999)
    expect(refreshThread).toHaveBeenCalledTimes(1)
  })

  it('is behind again when its list starts over, before anybody hears of what’s in it', async () => {
    const {timeline, emit, changed} = open()
    await timeline.caughtUp()
    const wasBehind: boolean[] = []
    changed.mockImplementation(async () => { wasBehind.push(timeline.isBehind) })
    emit({type: 'timeline_diff', subscription: 7, diffs: [{op: 'clear'}, {op: 'append', values: [item('z')]}]})
    expect(new Set(wasBehind)).toEqual(new Set([true]))
    await timeline.caughtUp()
    expect(timeline.isBehind).toBe(false)
  })

  it('leaves a server alone for as long as it says, also when that’s longer than anybody waits', async () => {
    vi.useFakeTimers()
    const refuse = async () => { throw new EngineError('timeline.refresh_thread', JSON.stringify(refusal(60_000))) }
    const {timeline, refreshThread, paginate} = open(refuse)
    await timeline.caughtUp()
    await expect(timeline.loadOlder()).rejects.toThrow('rate_limited')
    expect(paginate, 'nothing else is asked for either').not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(59_999)
    expect(refreshThread).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1)
    expect(refreshThread).toHaveBeenCalledTimes(2)
    expect(timeline.isBehind).toBe(false)
    await timeline.loadOlder()
  })

  it('is over when it can’t be opened: it asks for nothing and tells nobody to look again', async () => {
    vi.useFakeTimers()
    const refreshThread = vi.fn()
    const {engine, listeners} = fakeEngine({timeline: {subscribe: fail, refreshThread}})
    const changed = vi.fn(async () => {})
    const timeline = openTimeline(engine, '!r:x', changed, '$root')
    await expect(timeline.opened).rejects.toThrow()
    await vi.advanceTimersByTimeAsync(200_000)
    expect([changed, refreshThread].flatMap(({mock}) => mock.calls)).toEqual([])
    expect(listeners.size).toBe(0)
  })

  it('isn’t held up when the server is only slow', async () => {
    vi.useFakeTimers()
    const {timeline} = open(() => new Promise(resolve => setTimeout(resolve, 3000, done)))
    await vi.advanceTimersByTimeAsync(2900)
    expect(timeline.isHeldUp).toBe(false)
  })
})

describe('a thread whose first message the server doesn’t show us, as to somebody who joined later', () => {
  const refuse = async (status: 403 | 404) => { throw refusedWith(status) }
  const REFUSALS = [403, 404] as const

  it.each(REFUSALS)('takes that for an answer, and doesn’t ask again and again: %i', async status => {
    vi.useFakeTimers()
    const refreshThread = vi.fn(() => refuse(status))
    const {engine} = fakeEngine({timeline: {subscribe: async () => ({subscription: 7, items: [item('b')]}), refreshThread}})
    const timeline = openTimeline(engine, '!r:x', async () => {}, '$root')
    await vi.advanceTimersByTimeAsync(300_000)
    expect(timeline).toMatchObject({isBehind: false, reachedStart: true, isCutOff: true})
    expect(refreshThread).toHaveBeenCalledOnce()
    expect(await timeline.whole()).toBe(false)
  })

  it.each(REFUSALS)('has nothing older, however often somebody looks: %i', async status => {
    const paginate = vi.fn(() => refuse(status))
    const {engine, emit} = fakeEngine({timeline: {subscribe: async () => ({subscription: 7, items: [item('b')]}), refreshThread: () => new Promise(() => {}), paginate}})
    const timeline = openTimeline(engine, '!r:x', async () => {}, '$root')
    await timeline.loadOlder()
    expect(timeline).toMatchObject({reachedStart: true, isCutOff: true})
    emit({type: 'timeline_pagination', subscription: 7, reached_start: false})
    expect(timeline.reachedStart).toBe(true)
  })

  it('shows the rest once we may see it', async () => {
    const refreshThread = vi.fn(async () => ({added_reply: null, complete: true}))
    refreshThread.mockImplementationOnce(() => refuse(403))
    const {engine} = fakeEngine({timeline: {subscribe: async () => ({subscription: 7, items: [item('b')]}), refreshThread}})
    const timeline = openTimeline(engine, '!r:x', async () => {}, '$root')
    await timeline.caughtUp()
    timeline.catchUp()
    await timeline.caughtUp()
    expect(timeline).toMatchObject({isBehind: false, reachedStart: false, isCutOff: false})
  })

  it.each([[403, null], [404, null], [403, 'M_CONSENT_NOT_GIVEN']] as const)('takes nothing else for that, such as what a firewall says: %i %s', async (status, errcode) => {
    vi.useFakeTimers()
    const answers = [async () => { throw refusedWith(status, errcode) }, async () => ({added_reply: '$missed', complete: true})]
    const refreshThread = vi.fn(() => answers.length > 1 ? answers.shift()!() : answers[0]())
    const {engine, emit} = fakeEngine({timeline: {subscribe: async () => ({subscription: 7, items: [item('b')]}), refreshThread, paginate: async () => { throw refusedWith(status, errcode) }}})
    const timeline = openTimeline(engine, '!r:x', async () => {}, '$root')
    await expect(timeline.loadOlder()).rejects.toThrow(EngineError)
    await timeline.caughtUp()
    expect(timeline).toMatchObject({isBehind: true, reachedStart: false, isCutOff: false})
    emit({type: 'timeline_diff', subscription: 7, diffs: [{op: 'push_back', value: item('missed')}]})
    await vi.advanceTimersByTimeAsync(5000)
    expect(await timeline.whole()).toBe(true)
  })

  it('is no answer about a room', async () => {
    const {engine} = fakeEngine({timeline: {subscribe: async () => ({subscription: 7, items: []}), paginate: () => refuse(403)}})
    const timeline = openTimeline(engine, '!r:x', async () => {})
    await expect(timeline.loadOlder()).rejects.toThrow()
    expect(timeline).toMatchObject({reachedStart: false, isCutOff: false})
  })
})

it('tells of changes of the room’s state, not of who has read them, and which are the newest: also those above what waits to be sent', async () => {
  const topic = (id: string) => item(id, {content: {kind: 'state_event', event_type: 'm.room.topic', state_key: id, content: {}, prev_content: null, change: null}})
  const [waiting, day] = [item('waiting', {event_id: null, transaction_id: 't'}), item('day', {event_id: null})]
  const {engine, emit} = fakeEngine({timeline: {subscribe: async () => ({subscription: 7, items: [topic('there'), item('a'), day, waiting]})}})
  const told: [string, boolean][] = []
  const timeline = openTimeline(engine, '!r:x', async () => {}, null, {state: (changes, isNewest) => changes.forEach(({state_key: id}) => told.push([id, isNewest]))})
  await timeline.opened
  const diffs = [
    {op: 'insert', index: 2, value: topic('above')}, {op: 'insert', index: 1, value: topic('between')}, {op: 'push_front', value: topic('older')}, {op: 'push_back', value: topic('last')},
    {op: 'append', values: [topic('more'), item('b')]}, {op: 'set', index: 0, value: {...topic('older'), read_by: ['@bea:x']}}, {op: 'set', index: 0, value: topic('again')}, {op: 'reset', values: [topic('anew')]},
  ]
  emit({type: 'timeline_diff', subscription: 7, diffs} as never)
  expect(told).toEqual([['above', true], ['between', false], ['older', false], ['last', true], ['more', true], ['again', false], ['anew', false]])
})

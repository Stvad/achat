import fc from 'fast-check'
import {expect, vi} from 'vitest'
import {createAnswers, fuzz, mostly} from '@/fuzz.testing'
import {fakeEngine, item} from './engine.testing'
import {openTimeline} from './timeline'

/** What the server gives at once. */
const PAGE = 3

/** A thread on the server, and what the engine has of it. Before a gap something may be missing. A sync that skips
 *  replies leaves no gap, which is what achat has to make up for. */
const createThread = (stored: readonly boolean[], emit: (diff: object) => void) => {
  const replies = [...stored]
  const has = new Set(replies.keys())
  const gaps = new Set<number>()
  const answers = createAnswers()
  /** Changes can come after the answer that they belong to. */
  const onTheirWay: object[] = []
  const arrive = (most = Infinity) => onTheirWay.splice(0, most).forEach(emit)
  /** The server takes longer to answer than changes that were on their way by then take to arrive. */
  const ask = <T>(answer: () => T) => {
    const last = onTheirWay.at(-1)
    return answers.later(() => {
      if (last && onTheirWay.includes(last)) onTheirWay.splice(0, onTheirWay.indexOf(last) + 1).forEach(emit)
      return answer()
    })
  }
  const add = (at: number) => {
    if (has.has(at)) return false
    const [index, value] = [[...has].filter(other => other < at).length, item(String(at), {is_own: replies[at]})]
    onTheirWay.push(index === has.size ? {op: 'push_back', value} : {op: 'insert', index, value})
    return has.add(at)
  }
  const addPage = (from: number, end: number) => {
    const [isLinked, added]: [boolean, number[]] = [from === 0 || has.has(from), []]
    gaps.forEach(gap => gap > from && gap <= end && gaps.delete(gap))
    if (!isLinked) gaps.add(from)
    for (let at = from; at < end; at++) if (add(at)) added.push(at)
    return added
  }
  const newest = () => Math.max(...has)
  return {
    replies, answers, arrive,
    /** Somebody has read the first one. */
    read: () => void onTheirWay.push({op: 'set', index: 0, value: item('0', {is_own: replies[0]})}),
    isShown: (items: readonly {event_id: string | null}[]) => items.map(({event_id}) => event_id).join() === replies.map((_, at) => `$${at}`).join(),
    write: (isOwn: boolean, isSkipped: boolean) => {
      const at = replies.push(isOwn) - 1
      if (isSkipped) return
      gaps.add(at) // the engine can't know what came before
      add(at)
    },
    refresh: () => {
      const [before, end] = [newest(), replies.length]
      return ask(() => {
        if (newest() !== before) return {added_reply: null, complete: false}
        const added = addPage(Math.max(0, end - PAGE), end)
        return {added_reply: added.length ? `$${added.at(-1)}` : null, complete: !gaps.size}
      })
    },
    paginate: () => ask(() => {
      if (!gaps.size) return {reached_end: true, added: false}
      const gap = Math.max(...gaps)
      const added = addPage(Math.max(0, gap - PAGE), gap)
      return {reached_end: !gaps.size, added: added.length > 0}
    }),
  }
}

const isOwn = fc.integer({min: 0, max: 3}).map(n => n === 0)
const step = fc.oneof(
  fc.record({act: fc.constant('write' as const), isOwn, isSkipped: fc.boolean()}),
  fc.record({act: fc.constant('answer' as const), pick: fc.nat(3), ok: mostly, isAtOnce: fc.boolean()}),
  fc.record({act: fc.constantFrom('scroll' as const, 'wait' as const, 'read' as const, 'arrive one' as const)}),
)

fuzz('shows every reply that a sync left out, and says so before any of it counts as read', 300, fc.asyncProperty(
  fc.array(isOwn, {minLength: 1, maxLength: 4}), fc.array(isOwn, {maxLength: 8, size: 'max'}), fc.array(step, {maxLength: 25, size: 'max'}), async (stored, skipped, steps) => {
    vi.useFakeTimers()
    const thread = createThread(stored, diff => emit({type: 'timeline_diff', subscription: 7, diffs: [diff]}))
    const {engine, emit} = fakeEngine({timeline: {
      subscribe: async () => ({subscription: 7, items: stored.map((own, at) => item(String(at), {is_own: own}))}),
      unsubscribe: async () => null, refreshThread: thread.refresh, paginate: thread.paginate,
    }})
    skipped.forEach(own => thread.write(own, true))
    /** Since it fell behind: whether something of somebody else's was missing, and whether anything has come. */
    let [wasMissing, hasCome] = [skipped.includes(false), skipped.length > 0]
    const timeline = openTimeline(engine, '!r:x', async () => {}, '$root')
    const settle = (ms = 0) => vi.advanceTimersByTimeAsync(ms)
    const check = () => { if (!timeline.isBehind) expect(thread.isShown(timeline.items), 'all of it is shown').toBe(true) }
    await settle()
    for (const now of steps) {
      if (now.act === 'write') {
        const wasBehind = timeline.isBehind
        thread.write(now.isOwn, now.isSkipped)
        if (now.isSkipped) {
          timeline.catchUp()
          wasMissing = !now.isOwn || (wasBehind && wasMissing)
        } else thread.arrive()
        hasCome = true
      } else if (now.act === 'answer') {
        thread.answers.answer(now.pick, now.ok)
        if (now.isAtOnce) thread.arrive()
      } else if (now.act === 'scroll') timeline.loadOlder().catch(() => {})
      else if (now.act === 'read') thread.read()
      else if (now.act === 'arrive one') thread.arrive(1)
      else {
        thread.arrive()
        await settle(1000)
      }
      await settle()
      check()
    }
    for (let i = 0; i < 20 && timeline.isBehind; i++) {
      await thread.answers.answerAll(async () => {
        thread.arrive()
        await settle(1)
      })
      thread.arrive()
      await settle(60_000)
    }
    thread.arrive()
    expect(timeline.isBehind).toBe(false)
    check()
    if (wasMissing || !hasCome) expect(await timeline.whole()).toBe(wasMissing)
    timeline.close()
  }).afterEach(() => { vi.useRealTimers() }))

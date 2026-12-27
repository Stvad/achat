import fc from 'fast-check'
import {expect, vi} from 'vitest'
import {createAnswers, fuzz, mostly} from '@/fuzz.testing'
import {fakeEngine, item} from './engine.testing'
import {openTimeline} from './timeline'

/** What the server gives at once. */
const PAGE = 3

/** A reply on the server. It doesn't show when somebody ignores its author, but the engine has it all the same. */
interface Reply {isOwn: boolean; isIgnored: boolean; isDeleted: boolean}

/** A thread on the server, and what the engine has of it. Before a gap something may be missing. A sync that skips
 *  replies leaves no gap, which is what achat has to make up for. */
const createThread = (stored: readonly Omit<Reply, 'isDeleted'>[], emit: (diff: object) => void) => {
  const replies: Reply[] = stored.map(reply => ({...reply, isDeleted: false}))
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
  const shows = (at: number) => !replies[at].isIgnored && !replies[at].isDeleted
  const listed = () => [...has].filter(shows).sort((a, b) => a - b)
  const toItem = (at: number, over: object = {}) => item(String(at), {is_own: replies[at].isOwn, ...over})
  const add = (at: number) => {
    if (has.has(at)) return false
    has.add(at)
    if (!shows(at)) return true
    const [index, all, value] = [listed().indexOf(at), listed().length, toItem(at)]
    onTheirWay.push(index === all - 1 ? {op: 'push_back', value} : {op: 'insert', index, value})
    return true
  }
  /** What the server gives: it leaves out what was deleted. */
  const pageBefore = (end: number) => {
    const all = [...replies.keys()].filter(at => at < end && !replies[at].isDeleted)
    return {page: all.slice(-PAGE), isFirst: all.length <= PAGE}
  }
  const addPage = ({page, isFirst}: ReturnType<typeof pageBefore>, end: number) => {
    const from = isFirst ? 0 : page[0]
    const isLinked = isFirst || has.has(from)
    gaps.forEach(gap => gap > from && gap <= end && gaps.delete(gap))
    if (!isLinked) gaps.add(from)
    return page.filter(at => !replies[at].isDeleted && add(at))
  }
  const newest = () => Math.max(...has)
  return {
    replies, answers, arrive,
    /** Somebody has read, edited or reacted to one, or its key has come. */
    change: (pick: number, over: object) => {
      const all = listed()
      if (all.length) onTheirWay.push({op: 'set', index: pick % all.length, value: toItem(all[pick % all.length], over)})
    },
    remove: (pick: number) => {
      const at = pick % replies.length
      const index = listed().indexOf(at)
      replies[at].isDeleted = true
      if (index >= 0) onTheirWay.push({op: 'remove', index})
    },
    shown: () => [...replies.keys()].filter(shows).map(at => `$${at}`),
    isDeleted: (id: string) => replies[Number(id.slice(1))].isDeleted,
    write: (reply: Omit<Reply, 'isDeleted'>, isSkipped: boolean) => {
      const at = replies.push({...reply, isDeleted: false}) - 1
      if (isSkipped) return
      gaps.add(at) // the engine can't know what came before
      add(at)
    },
    refresh: () => {
      const [before, end] = [newest(), replies.length]
      const page = pageBefore(end)
      return ask(() => {
        if (newest() !== before) return {added_reply: null, complete: false}
        const added = addPage(page, end)
        return {added_reply: added.length ? `$${added.at(-1)}` : null, complete: !gaps.size}
      })
    },
    paginate: () => {
      const gap = Math.max(...gaps)
      const page = pageBefore(gap)
      return ask(() => {
        if (!gaps.has(gap)) return {reached_end: !gaps.size, added: false}
        const added = addPage(page, gap)
        return {reached_end: !gaps.size, added: added.some(shows)}
      })
    },
  }
}

const oneIn = (n: number) => fc.integer({min: 1, max: n}).map(one => one === 1)
const reply = fc.record({isOwn: oneIn(4), isIgnored: oneIn(6)}).map(({isOwn, isIgnored}) => ({isOwn, isIgnored: isIgnored && !isOwn}))
const UNREADABLE = {content: {kind: 'unable_to_decrypt'}}
const step = fc.oneof(
  {weight: 3, arbitrary: fc.record({act: fc.constant('write' as const), reply, isSkipped: fc.boolean()})},
  {weight: 3, arbitrary: fc.record({act: fc.constant('answer' as const), pick: fc.nat(3), ok: mostly, isAtOnce: fc.boolean()})},
  {weight: 2, arbitrary: fc.record({act: fc.constantFrom('scroll' as const, 'wait' as const, 'arrive one' as const)})},
  {weight: 1, arbitrary: fc.record({act: fc.constant('change' as const), pick: fc.nat(20), over: fc.constantFrom({}, {read_by: ['@c:x']}, {reactions: [{key: '👍', senders: ['@c:x']}]}, UNREADABLE)})},
  {weight: 1, arbitrary: fc.record({act: fc.constant('delete' as const), pick: fc.nat(20)})},
)

fuzz('shows every reply that a sync left out, and says so before any of it counts as read', 300, fc.asyncProperty(
  fc.array(reply, {minLength: 1, maxLength: 4}), fc.array(reply, {maxLength: 8, size: 'max'}), fc.array(step, {maxLength: 25, size: 'max'}), async (stored, skipped, steps) => {
    vi.useFakeTimers()
    const thread = createThread(stored, diff => emit({type: 'timeline_diff', subscription: 7, diffs: [diff]}))
    const {engine, emit} = fakeEngine({timeline: {
      subscribe: async () => ({subscription: 7, items: stored.flatMap(({isOwn, isIgnored}, at) => (isIgnored ? [] : [item(String(at), {is_own: isOwn})]))}),
      unsubscribe: async () => null, refreshThread: thread.refresh, paginate: thread.paginate,
    }})
    skipped.forEach(reply => thread.write(reply, true))
    const isNews = ({isOwn, isIgnored}: Omit<Reply, 'isDeleted'>) => !isOwn && !isIgnored
    /** Since it fell behind: whether something of somebody else's was missing, and whether anything has come. */
    let [wasMissing, hasCome] = [skipped.some(isNews), skipped.length > 0]
    /** One that was missing can be deleted before anybody looks, or somebody ignored have written all of it. Then either will do. */
    let isEither = skipped.some(({isIgnored}) => isIgnored)
    const timeline = openTimeline(engine, '!r:x', async () => {}, '$root')
    const settle = (ms = 0) => vi.advanceTimersByTimeAsync(ms)
    const shown = () => timeline.items.map(({event_id}) => event_id!)
    /** A deletion can still be on its way. */
    const check = () => { if (!timeline.isBehind) expect(shown().filter(id => !thread.isDeleted(id)), 'all of it is shown').toEqual(thread.shown()) }
    await settle()
    for (const now of steps) {
      if (now.act === 'write') {
        const wasBehind = timeline.isBehind
        thread.write(now.reply, now.isSkipped)
        if (now.isSkipped) {
          timeline.catchUp()
          wasMissing = isNews(now.reply) || (wasBehind && wasMissing)
          isEither = now.reply.isIgnored || (wasBehind && isEither)
        } else thread.arrive()
        hasCome = true
      } else if (now.act === 'answer') {
        thread.answers.answer(now.pick, now.ok)
        if (now.isAtOnce) thread.arrive()
      } else if (now.act === 'scroll') timeline.loadOlder().catch(() => {})
      else if (now.act === 'change') thread.change(now.pick, now.over)
      else if (now.act === 'delete') {
        thread.remove(now.pick)
        isEither ||= timeline.isBehind
      } else if (now.act === 'arrive one') thread.arrive(1)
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
    expect(shown()).toEqual(thread.shown())
    if (!isEither && (wasMissing || !hasCome)) expect(await timeline.whole()).toBe(wasMissing)
    timeline.close()
  }).afterEach(() => { vi.useRealTimers() }))

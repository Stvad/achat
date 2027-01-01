import {setImmediate} from 'node:timers'
import fc from 'fast-check'
import {expect, vi} from 'vitest'
import {EngineError} from '@/engine/engine'
import {fuzz} from '@/fuzz.testing'
import {fakeEngine, item} from './engine.testing'
import {openTimeline} from './timeline'

// A room or a thread whose list starts over with the newest messages after a gap in syncing, on a server that is
// slow, refuses for a while or altogether, or can't be reached, and that is closed at any moment. What shows has no holes, or the
// thread says that it's behind. It goes on until it has everything, but not sooner than the server said, and not
// once it's closed. Nobody waits for ever. Replies that a thread doesn't hear of are in catchUp.fuzz.test.ts.
//
// The engine here keeps messages as the real one does (`event_cache` in matrix-rust-sdk, with our patches): only
// the newest are in memory, the others are saved, and gaps are among them. Its limits are smaller, so that short
// conversations get to them. Left out: messages of one's own, deleted ones, and that two answers
// can overlap, which the library's own random test has (`threads/refresh.rs`).

/** Really 128, 20 and 50. */
const [SAVED_TOGETHER, SHOWN_AT_FIRST, FROM_STORE] = [4, 3, 4]

interface Sync {skipped: number; brought: number}
interface Case {
  thread: boolean
  opens: boolean
  /** Messages from before this device heard of any, and the syncs before the conversation was opened. */
  old: number
  before: Sync[]
  /** Which ones in a room don't show, such as reactions. */
  hidden: boolean[]
  /** The most the server gives at once. */
  most: number
  /** How long each answer takes, and each change to the list, in whole milliseconds. Used in turn. */
  answers: number[]
  lags: number[]
}

const inTurn = <T>(list: T[]) => {
  let i = 0
  return () => list[i++ % list.length]
}
const range = (from: number, to: number) => Array.from({length: Math.max(0, to - from)}, (_, i) => from + i)

/** vitest's own waits for the real one between any two timers, which takes far longer than the code. */
const createClock = () => {
  let [now, next] = [0, 1]
  const timers = new Map<number, {at: number; act: () => void}>()
  vi.stubGlobal('setTimeout', (act: () => void, ms = 0) => {
    timers.set(next, {at: now + Math.max(0, ms), act})
    return next++
  })
  vi.stubGlobal('clearTimeout', (id: number) => timers.delete(id))
  vi.spyOn(Date, 'now').mockImplementation(() => now)
  const settle = () => new Promise<void>(resolve => { setImmediate(resolve) })
  return {
    now: () => now,
    timers: () => timers.size,
    sleep: (ms: number) => new Promise<void>(resolve => { setTimeout(resolve, ms) }),
    pass: async (ms: number, check: () => void) => {
      const end = now + ms
      await settle()
      check()
      for (;;) {
        const [due] = [...timers].filter(([, {at}]) => at <= end).sort(([a, x], [b, y]) => x.at - y.at || a - b)
        if (!due) break
        timers.delete(due[0])
        now = due[1].at
        due[1].act()
        await settle()
        check()
      }
      now = end
    },
  }
}

/** Messages are named by their place on the server. The first is what a thread is about. */
const createWorld = ({thread, opens, old, before, hidden, most, answers, lags}: Case) => {
  const clock = createClock()
  const {now, sleep} = clock
  const [answerTime, lag] = [inTurn(answers), inTurn(lags)]

  let length = 1 + old
  const isShown = (place: number) => thread || place === 0 || !hidden[place % hidden.length]

  /** What the engine has of that, in order, and the first of these in memory. */
  let [known, first] = [[old], old]
  const loaded = () => known.filter(place => place >= first)
  const isKnown = (place: number) => known.includes(place)
  const add = (places: number[]) => { known = [...new Set([...known, ...places])].sort((a, b) => a - b) }
  /** Something may be missing right before the message `at`: what the server has before `token`. */
  interface Gap {at: number; token: number; isLoaded: boolean}
  let gaps: Gap[] = []
  const addGap = (at: number) => { gaps = [...gaps, {at, token: at, isLoaded: true}].sort((a, b) => a.at - b.at) }
  if (old) addGap(old)
  const gap = () => gaps.findLast(({isLoaded}) => isLoaded)
  /** Loads what's saved right before the first message: some of the others, or a gap. */
  const loadSaved = () => {
    const before = gaps.findLast(({at, isLoaded}) => at === first && !isLoaded)
    if (before) {
      before.isLoaded = true
      return {gap: before, brought: 0}
    }
    const chunk: number[] = []
    for (const place of known.filter(place => place < first).reverse()) {
      if (chunk.push(place) === SAVED_TOGETHER || gaps.some(({at}) => at === place)) break
    }
    first = chunk.at(-1) ?? first
    return {gap: undefined, brought: chunk.length}
  }
  const loadOnlyNewest = () => {
    gaps.forEach(gap => { gap.isLoaded = false })
    first = Infinity
    loadSaved()
  }

  // What the page hears.
  let isFollowed = false
  /** In order, but late. The list and how far it goes back don't wait for each other. */
  const createLane = () => {
    const queue: {at: number; event: object; delivered: () => void}[] = []
    let [last, numTold] = [0, 0]
    const deliver = () => {
      const next = queue.shift()
      if (!next || !isFollowed) return
      next.delivered()
      emit({subscription: 7, ...next.event})
    }
    return {
      tell: (event: object, delivered = () => {}) => {
        if (!isFollowed) return
        numTold++
        queue.push({at: now(), event, delivered})
        last = Math.max(last, now() + lag())
        setTimeout(deliver, last - now())
      },
      flush: (before: number) => { while (queue.length && queue[0].at < before) deliver() },
      isEmpty: () => !queue.length, told: () => numTold, heard: () => numTold - queue.length,
    }
  }
  const [list, paging] = [createLane(), createLane()]

  /** Only a room says where it starts, and keeps the first of its rows to itself until it's asked for more. */
  let [hasStart, skip] = [false, 0]
  /** Whether it said last that the start is reached, and the list hasn't started over since. */
  let saysStart = false
  let told: string[] = []
  /** How many of the changes that were heard did more than add messages at the end. */
  let numOther = 0
  const rows = () => [...hasStart ? ['start'] : [], ...loaded().filter(isShown).map(String)]
  const row = (id: string) => (id === 'start' ? {...item(id), row: 'timeline_start', event_id: null} : item(id))
  const tellChanges = () => {
    const next = rows().slice(skip)
    const diffs: {op: string; [part: string]: unknown}[] = []
    // Older ones come one by one from the newest on, as in the engine.
    next.toReversed().filter(id => !told.includes(id)).forEach(id => {
      const index = told.filter(other => next.indexOf(other) < next.indexOf(id)).length
      diffs.push(index === 0 ? {op: 'push_front', value: row(id)} : index === told.length ? {op: 'push_back', value: row(id)} : {op: 'insert', index, value: row(id)})
      told = told.toSpliced(index, 0, id)
    })
    if (diffs.length) list.tell({type: 'timeline_diff', diffs}, () => { if (diffs.some(diff => diff.op !== 'push_back')) numOther++ })
  }
  const startOver = () => {
    hasStart = false
    skip = Math.max(0, skip - Math.max(0, skip + told.length - rows().length))
    told = rows().slice(skip)
    list.tell({type: 'timeline_diff', diffs: [{op: 'clear'}, {op: 'append', values: told.map(row)}]}, () => {
      saysStart = false
      calls.news++
      numOther++
    })
  }

  // The server.
  const troubles: {code: string; retry_after_ms?: number | null}[] = []
  const ask = async (before: number, count: number) => {
    const oldest = thread ? 1 : 0 // it doesn't count what a thread is about
    const start = Math.max(oldest, before - Math.min(count, most))
    const answer = {page: range(start, before), next: start > oldest ? start : null}
    const trouble = troubles.shift()
    await sleep(answerTime())
    if (trouble) throw new EngineError('request', JSON.stringify(trouble))
    return answer
  }

  // The engine.
  /** Adds a page with news after these gaps. Messages it has that were before them move with it. */
  const merge = (page: number[], next: number | null, after: Gap[]) => {
    // The oldest messages of a thread's page stay as they are if they're known, and nothing is missing after them.
    const isJoined = next === null || (thread && isKnown(page[0]))
    const start = isJoined ? page.find(place => !isKnown(place))! : page[0]
    after.forEach(gap => { gap.at = Math.min(gap.at, start) })
    if (!isJoined) addGap(start)
    first = Math.min(first, start)
    add(page)
  }
  const isWhole = () => known[0] === first && !gaps.length
  /** Null when it was about a list that's gone. */
  const pageOnce = async (count: number): Promise<{reached: boolean; brought: number} | null> => {
    let from = gap()
    if (!from) {
      const saved = loadSaved()
      tellChanges()
      if (!saved.gap) return {reached: isWhole(), brought: saved.brought}
      from = saved.gap
    }
    const {page, next} = await ask(from.token, count)
    if (!from.isLoaded || !gaps.includes(from)) return null
    if (thread && next === null) page.unshift(0)
    const after = gaps.slice(0, gaps.indexOf(from))
    gaps = gaps.filter(gap => gap !== from)
    const isNews = !page.every(isKnown)
    if (isNews) merge(page, next, after)
    tellChanges()
    return {reached: isWhole(), brought: isNews ? page.length : 0}
  }
  /** Of a room, which also pages by itself. Whoever asks meanwhile waits for the same page. */
  let status: 'idle' | 'start' | ReturnType<typeof pageOnce> = 'idle'
  const setStatus = (next: typeof status) => {
    if (next === status) return
    status = next
    if (next === 'start') {
      hasStart = true
      tellChanges()
    }
    tellStatus()
  }
  const tellStatus = () => {
    const reached_start = status === 'start' && skip === 0
    paging.tell({type: 'timeline_pagination', loading: typeof status !== 'string', reached_start}, () => { saysStart = reached_start })
  }
  const pageRoom = async (count: number) => {
    while (status !== 'start') {
      const running = status === 'idle' ? pageOnce(count) : status
      setStatus(running)
      const outcome = await running.catch(error => {
        if (status === running) setStatus('idle')
        throw error
      })
      if (status === running) setStatus(outcome?.reached ? 'start' : 'idle')
      if (outcome?.brought && !outcome.reached) return false
    }
    return true
  }
  const paginate = async (count: number) => {
    const before = rows().length
    if (thread) {
      let outcome
      do outcome = await pageOnce(count)
      while (!outcome)
      return {reached_end: outcome.reached, added: rows().length > before}
    }
    const revealed = Math.min(skip, count)
    skip -= revealed
    tellChanges()
    return {reached_end: revealed < count && await pageRoom(count - revealed), added: rows().length > before}
  }
  const refreshThread = async (count: number) => {
    for (let enough = loaded().length; enough < FROM_STORE;) {
      const saved = loadSaved()
      if (!saved.gap && !saved.brought) break
      enough += saved.brought
    }
    tellChanges()
    const newest = loaded().at(-1)
    const {page, next} = await ask(length, count)
    if (next === null) page.unshift(0)
    if (loaded().at(-1) !== newest) return {added_reply: null, complete: false} // it may lack what arrived meanwhile
    // Nothing is missing between two that follow each other in the page.
    const previous = (at: number) => loaded().findLast(place => place < at) ?? -1
    gaps = gaps.filter(({at}) => !page.includes(at) || !page.includes(previous(at)))
    const missing = page.findLast(place => !isKnown(place))
    if (missing !== undefined) merge(page, next, gaps)
    tellChanges()
    return {added_reply: !missing ? null : `$${missing}`, complete: !gap()}
  }

  /** When something may be asked again, after it failed, and after a long refusal anything at all. */
  const pauses = {paginate: 0, refreshThread: 0, all: 0, heardAt: 0}
  const calls = {number: 0, tooSoon: '', fruitless: 0,
    /** Reasons to ask again at once that came since, each for once: the list started over, or there's a connection. */
    news: 0,
    /** How often the page that's being loaded was refused. */
    refusals: 0,
    /** Of the last page: what had been heard when it was asked for, and what was told by its answer. */
    page: {otherBefore: 0, told: 0}}
  const running = new Set<object>()
  const state = () => `${known}|${JSON.stringify(gaps)}|${first}`
  const call = async <Answer>(what: 'paginate' | 'refreshThread', act: () => Promise<Answer>) => {
    const [at, had, me] = [now(), state(), {}]
    running.add(me)
    calls.number++
    if (what === 'refreshThread' && at >= pauses[what]) calls.news = Math.min(calls.news, 1)
    // Within a millisecond, one can't know of the other.
    if (at < pauses.all && at > pauses.heardAt) calls.tooSoon ||= `${what} at ${at} ms, but the server wants nothing before ${pauses.all} ms`
    else if (at < pauses[what]) {
      if (what === 'refreshThread' && calls.news) calls.news--
      else calls.tooSoon ||= `${what} at ${at} ms, not after ${pauses[what]} ms`
    }
    const otherBefore = numOther
    let arrive = () => {}
    try {
      const answer = await act()
      calls.fruitless = had === state() ? calls.fruitless + 1 : 0
      const page = {otherBefore, told: list.told()}
      arrive = () => {
        pauses[what] = 0
        if (what === 'paginate') [calls.refusals, calls.page] = [0, page]
      }
      return answer
    } catch (error) {
      const {code, errcode, retryAfterMs} = error as EngineError
      const wait = code === 'rate_limited' ? retryAfterMs ?? 500 : 0
      const isRefusal = thread && errcode === 'M_FORBIDDEN'
      arrive = () => {
        if (wait > 10_000) [pauses.all, pauses.heardAt] = [Math.max(pauses.all, now() + wait), now() < pauses.all ? pauses.heardAt : now()]
        else pauses[what] = now() + (wait || (what === 'refreshThread' && !isRefusal ? 5000 : 0))
        if (what === 'paginate') calls.refusals = wait && wait <= 10_000 && calls.refusals < 5 ? calls.refusals + 1 : 0
      }
      throw error
    } finally {
      // What was told before a request gets here before its answer does. Its own news may come after it.
      await sleep(lag())
      list.flush(at)
      paging.flush(at)
      running.delete(me)
      arrive()
    }
  }

  const sync = ({skipped, brought}: Sync) => {
    const start = length + skipped
    length = start + brought
    // A thread gets a gap before each sync's replies, whether something is missing there or not.
    if (skipped || thread) addGap(start)
    add(range(start, length))
    if (!skipped) return tellChanges()
    loadOnlyNewest()
    if (!thread) setStatus('idle')
    startOver()
  }
  before.forEach(sync)
  loadOnlyNewest()

  const {engine, emit, listeners} = fakeEngine({timeline: {
    subscribe: async () => {
      await sleep(answerTime())
      if (!opens) throw new EngineError('request', JSON.stringify({code: 'unavailable'}))
      skip = thread ? 0 : Math.max(0, rows().length - SHOWN_AT_FIRST)
      told = rows().slice(skip)
      isFollowed = true
      const items = told.map(row)
      if (!thread) tellStatus()
      await sleep(answerTime())
      return {subscription: 7, items, aggregations: []}
    },
    unsubscribe: async () => { isFollowed = false },
    paginate: ({count}: {count: number}) => call('paginate', () => paginate(count)),
    refreshThread: ({count}: {count: number}) => call('refreshThread', () => refreshThread(count)),
  }})

  return {
    ...clock, engine, listeners, sync, troubles, calls, pauses, isShown, length: () => length, saysStart: () => saysStart,
    /** Nothing is on its way, and nothing is being worked on that will bring more. */
    isQuiet: () => list.isEmpty() && paging.isEmpty() && !running.size && typeof status === 'string',
    /** The last page isn't here yet, but something else is, which `loadOlder` can't tell from it. */
    isPageLate: () => numOther > calls.page.otherBefore && list.heard() < calls.page.told,
    /** As when it falls behind with its own news. */
    tellAnew: startOver, pageByItself: () => void pageRoom(most).catch(() => {}),
  }
}

const synced = fc.record({skipped: fc.oneof({weight: 2, arbitrary: fc.constant(0)}, {weight: 1, arbitrary: fc.integer({min: 1, max: 9})}), brought: fc.integer({min: 1, max: 3})})
const times = (usual: number, most: number) => fc.array(fc.oneof({weight: 2, arbitrary: fc.nat(usual)}, {weight: 1, arbitrary: fc.nat(most)}), {minLength: 1, maxLength: 8, size: 'max'})
const cases = fc.record<Case>({
  thread: fc.boolean(), opens: fc.integer({min: 0, max: 20}).map(n => n < 20), old: fc.nat(12), before: fc.array(synced, {maxLength: 6, size: 'max'}),
  hidden: fc.array(fc.boolean(), {minLength: 1, maxLength: 5, size: 'max'}), most: fc.integer({min: 2, max: 6}),
  answers: times(300, 4000),
  lags: times(30, 1000), // achat gives them two seconds
})
const trouble = fc.oneof(
  fc.record({code: fc.constant('rate_limited'), retry_after_ms: fc.constantFrom(null, 300, 2000, 20_000, 60_000)}),
  fc.constant({code: 'unavailable'}),
  // Of a thread, that's an answer, but only from the server itself.
  fc.constantFrom('M_FORBIDDEN', null).map(errcode => ({code: 'denied', report: {frames: [], http: {status: 403, errcode}}})),
)
const step = fc.oneof(
  {weight: 4, arbitrary: fc.record({act: fc.constant('sync' as const), news: synced})},
  {weight: 4, arbitrary: fc.record({act: fc.constant('load older' as const), count: fc.constantFrom(undefined, 1, 2, 4)})},
  {weight: 2, arbitrary: fc.record({act: fc.constant('trouble' as const), all: fc.array(trouble, {minLength: 1, maxLength: 8, size: 'max'})})},
  {weight: 2, arbitrary: fc.record({act: fc.constantFrom('online' as const, 'wait for a try' as const, 'wait until whole' as const, 'page by itself' as const, 'tell anew' as const)})},
)
const steps = fc.array(fc.tuple(step, fc.oneof({weight: 4, arbitrary: fc.nat(500)}, {weight: 1, arbitrary: fc.nat(20_000)})), {maxLength: 25, size: 'max'})

fuzz('shows a conversation without holes when its list starts over, and leaves a server alone that refuses', 150, fc.asyncProperty(cases, steps, fc.option(fc.nat(25), {freq: 4}), async (one, steps, closeAt) => {
  const world = createWorld(one)
  try {
    const state = () => [timeline.items.map(item => item.event_id).join(), timeline.reachedStart, timeline.isBehind, timeline.isHeldUp].join(' | ')
    let heard = ''
    /** The newest of a room, and what that was before its list started over. */
    let [newest, newestBefore] = [-1, -1]
    const timeline = openTimeline(world.engine, '!r:x', async () => {
      heard = state()
      if (timeline.isBehind) newestBefore = newest
      else newest = Math.max(newest, ...places())
    }, one.thread ? '$0' : null)
    let isClosed = !one.opens
    const places = () => timeline.items.flatMap(({event_id}) => (event_id ? [Number(event_id.slice(1))] : []))
    const check = () => {
      const {calls, pauses} = world
      expect(calls.tooSoon).toBe('')
      expect(calls.fruitless, 'asks in a row that bring nothing').toBeLessThan(5)
      if (isClosed) return
      if (timeline.isHeldUp) expect(calls.refusals, 'a page is held up only by a server that refuses').toBeGreaterThan(0)
      else expect(calls.refusals > 0 && world.now() < pauses.paginate, 'it says that a page is held up').toBe(false)
      if (!timeline.items.length) return
      const shown = places()
      const at = `at ${world.now()} ms: ${shown}`
      expect(heard, `whoever shows it hears of every change, ${at}`).toBe(state())
      // What a late page brings isn't known to be missing.
      if (timeline.isCutOff) expect(timeline.reachedStart, `nothing older is there to be asked for, ${at}`).toBe(true)
      else if (!one.thread || !timeline.isBehind && !world.isPageLate()) expect(shown, `nothing is missing, ${at}`).toEqual(range(shown[0], shown.at(-1)! + 1).filter(world.isShown))
      if (timeline.reachedStart && !timeline.isCutOff && world.isQuiet()) expect(shown[0], `the first message is there, ${at}`).toBe(0)
      if (world.saysStart()) expect(timeline.reachedStart, `the engine says that it's the start, ${at}`).toBe(true)
    }
    let [waiting, asked, loading, wasWhole] = [0, 0, 0, true]
    const wait = (promise: Promise<unknown>) => {
      waiting++
      promise.catch(() => {}).finally(() => { waiting-- })
    }
    const askWhole = () => {
      const startedOver = !one.thread && timeline.isBehind
      wait(timeline.whole().then(wasMissing => {
        wasWhole &&= !timeline.isBehind
        if (startedOver && !wasMissing) wasWhole &&= !range(newestBefore + 1, places()[0]).some(world.isShown)
      }))
    }
    for (const [i, [now, ms]] of steps.entries()) {
      world.calls.fruitless = 0
      if (i === closeAt) {
        isClosed = true
        timeline.close()
        asked = world.calls.number
      }
      if (now.act === 'sync') world.sync(now.news)
      else if (now.act === 'load older') {
        if (!loading) world.pauses.paginate = 0 // somebody who was told that it failed may ask again
        loading++
        const load = timeline.loadOlder(now.count)
        load.catch(() => {}).finally(() => { loading-- })
        wait(load)
      } else if (now.act === 'trouble') world.troubles.push(...now.all)
      else if (now.act === 'online') {
        world.troubles.length = 0
        world.calls.news++
        timeline.catchUp()
      } else if (now.act === 'wait for a try') wait(timeline.caughtUp())
      else if (now.act === 'wait until whole') askWhole()
      else if (now.act === 'page by itself') { if (!one.thread) world.pageByItself() }
      else world.tellAnew()
      await world.pass(ms, check)
    }
    world.troubles.length = 0
    for (let i = 0; i < 40 && !isClosed && (one.thread && timeline.isBehind || !world.isQuiet()); i++) await world.pass(10_000, check)
    await world.pass(70_000, check)
    if (timeline.isCutOff && !isClosed) {
      timeline.catchUp() // now that the server says more
      for (let i = 0; i < 40 && timeline.isBehind; i++) await world.pass(10_000, check)
      expect(timeline.isCutOff).toBe(false)
    }
    const checkAnswers = () => {
      expect(waiting, 'nobody waits any more').toBe(0)
      expect(wasWhole, 'it was whole when it said so').toBe(true)
    }
    if (isClosed) {
      checkAnswers()
      expect(world.calls.number, 'nothing is asked after closing').toBe(asked)
      expect(world.listeners.size).toBe(0)
      expect(world.timers()).toBe(0)
      return
    }
    if (one.thread) expect(timeline.isBehind, 'it goes on until nothing is missing').toBe(false)
    else askWhole() // which waits for the first one that's listed
    for (let pages = 0; !timeline.reachedStart; pages++) {
      expect(pages, 'it gets to the start').toBeLessThan(100)
      wait(timeline.loadOlder())
      await world.pass(10_000, check)
    }
    while (!world.isQuiet()) await world.pass(1000, check) // the first message can come after the news that it's the start
    expect(places()).toEqual(range(0, world.length()).filter(world.isShown))
    await world.pass(1000, check)
    checkAnswers()
    expect(timeline.isBehind, 'nobody who asked is left in doubt').toBe(false)
  } finally {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  }
}))

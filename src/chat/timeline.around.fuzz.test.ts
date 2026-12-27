import fc from 'fast-check'
import {expect, vi} from 'vitest'
import {EngineError} from '@/engine/engine'
import {fuzz, mostly} from '@/fuzz.testing'
import {fakeEngine, item} from './engine.testing'
import {openTimeline} from './timeline'

// The messages around an old one, with pages loaded at both ends at once, on a server that's slow or refuses. As in
// the real engine: what a page brings comes after the answer, `added` is always false, a page at the front
// comes as single inserts below a row that's always first, and what's in the list still changes, but nothing new comes.
// What shows never has holes, an end is reached only when everything up to it is there, and nobody waits for ever.

const FIRST_ROW = {...item('date'), row: 'date_divider', event_id: null}

interface Case {
  /** How many there are, which one it's around, and how many come with it on each side. */
  length: number
  middle: number
  around: number
  answers: number[]
  lags: number[]
  works: boolean[]
}
const inTurn = <T>(list: T[]) => {
  let i = 0
  return () => list[i++ % list.length]
}
const sleep = (ms: number) => new Promise<void>(resolve => { setTimeout(resolve, ms) })

const createWorld = ({length, middle, around, answers, lags, works}: Case) => {
  const [answerTime, lag, isUp] = [inTurn(answers), inTurn(lags), inTurn(works)]
  let isMended = false
  let [from, to] = [Math.max(0, middle - around), Math.min(length, middle + around + 1)]
  let last = 0
  const running = {backward: 0, forward: 0}
  const problems: string[] = []
  const tell = (...diffs: object[]) => {
    last = Math.max(last, Date.now() + lag())
    setTimeout(() => {
      emit({type: 'timeline_diff', subscription: 7, diffs})
    }, last - Date.now())
  }
  const rows = () => [FIRST_ROW, ...Array.from({length: to - from}, (_, i) => item(`${from + i}`))]
  const {engine, emit} = fakeEngine({timeline: {
    subscribe: async ({focus}: {focus: unknown}) => {
      expect(focus).toEqual({kind: 'event', event_id: `$${middle}`})
      await sleep(answerTime())
      return {subscription: 7, items: rows(), aggregations: []}
    },
    unsubscribe: async () => {},
    paginate: async ({direction, count}: {direction: 'backward' | 'forward'; count: number}) => {
      if (++running[direction] > 1) problems.push(`two pages at once, ${direction}`)
      try {
        const works = isMended || isUp()
        await sleep(answerTime())
        if (!works) throw new EngineError('request', JSON.stringify({code: 'unavailable'}))
        if (direction === 'backward') {
          const page = Array.from({length: Math.min(count, from)}, (_, i) => from - 1 - i)
          from -= page.length
          if (page.length) tell(...page.map(place => ({op: 'insert', index: 1, value: item(`${place}`)})))
          return {reached_end: from === 0, added: false}
        }
        const page = Array.from({length: Math.min(count, length - to)}, (_, i) => to + i)
        if (page.length) tell({op: 'set', index: 1, value: item(`${from}`)}, ...page.map(place => ({op: 'push_back', value: item(`${place}`)})))
        to += page.length
        return {reached_end: to === length, added: false}
      } finally {
        running[direction]--
      }
    },
  }})
  return {engine, problems, change: () => tell({op: 'set', index: 1, value: item(`${from}`)}), mend: () => { isMended = true }}
}

const times = fc.array(fc.nat(1200), {minLength: 1, maxLength: 6})
const cases = fc.integer({min: 1, max: 40}).chain(length => fc.record<Case>({
  length: fc.constant(length), middle: fc.nat(length - 1), around: fc.nat(6), answers: times, lags: times, works: fc.array(mostly, {minLength: 1, maxLength: 6}).filter(all => all.includes(true)),
}))
const steps = fc.array(fc.record({act: fc.constantFrom('older' as const, 'newer' as const, 'change' as const), count: fc.integer({min: 1, max: 9}), wait: fc.nat(1500)}), {maxLength: 20})

fuzz('shows the messages around one without holes, and says rightly whether there are more at each end', 200, fc.asyncProperty(cases, steps, async (one, steps) => {
  vi.useFakeTimers()
  try {
    const world = createWorld(one)
    let heard = ''
    const state = () => `${timeline.items.map(({id}) => id).join()} ${timeline.reachedStart} ${timeline.hasNewer}`
    const timeline = openTimeline(world.engine, '!r:x', async () => { heard = state() }, null, undefined, undefined, `$${one.middle}`)
    const places = () => timeline.items.flatMap(({event_id}) => (event_id ? [Number(event_id.slice(1))] : []))
    const check = () => {
      const shown = places()
      if (!shown.length) return
      expect(shown).toEqual(shown.map((_, i) => shown[0] + i))
      if (timeline.reachedStart) expect(shown[0], 'the first is there').toBe(0)
      if (!timeline.hasNewer) expect(shown.at(-1), 'the last is there').toBe(one.length - 1)
      expect(heard, 'whoever shows it hears of it').toBe(state())
    }
    const pass = async (ms: number) => {
      for (let left = ms; left > 0; left -= 100) {
        await vi.advanceTimersByTimeAsync(100)
        check()
      }
    }
    await pass(3000)
    expect(places()).toContain(one.middle)
    let waiting = 0
    const load = (act: 'older' | 'newer', count?: number) => {
      waiting++
      const had = places()
      const isEnd = () => (act === 'older' ? timeline.reachedStart : !timeline.hasNewer)
      void (act === 'older' ? timeline.loadOlder(count) : timeline.loadNewer(count)).then(() => {
        // Otherwise whoever asks for more by looking at what's shown would ask at once again.
        expect(isEnd() || places().length > had.length, 'the page is there').toBe(true)
      }, error => expect((error as EngineError).code).toBe('unavailable')).finally(() => { waiting-- })
    }
    for (const {act, count, wait} of steps) {
      if (act === 'change') world.change()
      else load(act, count)
      await pass(wait)
    }
    await pass(10_000)
    world.mend()
    for (let i = 0; (!timeline.reachedStart || timeline.hasNewer) && i < 60; i++) {
      load('older')
      load('newer')
      await pass(5000)
    }
    expect(places()).toEqual(Array.from({length: one.length}, (_, i) => i))
    expect(waiting, 'nobody waits any more').toBe(0)
    expect(world.problems).toEqual([])
    timeline.close()
    expect(vi.getTimerCount()).toBe(0)
  } finally {
    vi.useRealTimers()
  }
}))

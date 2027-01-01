import fc from 'fast-check'
import {expect, vi} from 'vitest'
import {fuzz} from '@/fuzz.testing'
import {holdNewsWhileAsking, LONGEST_MS} from './newsAfterAsking'

const SYNC = 'https://x.org/_matrix/client/v3/sync'
const ms = fc.constantFrom(0, 1, 400, 6000, 14_999, 15_000, 15_001, 40_000)
/** When each begins, and how long it takes: a question, or an answer with news. */
const story = fc.array(fc.record({after: ms, isQuestion: fc.boolean(), takes: ms, fails: fc.boolean()}), {minLength: 1, maxLength: 12})

fuzz('no news come while a question is on its way, and none wait longer than that or than the limit', 300, fc.asyncProperty(story, async steps => {
  vi.useFakeTimers()
  try {
    const pause = (time: number) => new Promise<void>(resolve => { setTimeout(resolve, time) })
    let takes = 0
    const news = holdNewsWhileAsking(async () => {
      await pause(takes)
      return new Response('{}')
    })
    const [questions, heard] = [[] as {from: number; to: number}[], [] as {ready: number; at: number}[]]
    for (const {after, isQuestion, takes: time, fails} of steps) {
      await vi.advanceTimersByTimeAsync(after)
      const from = Date.now()
      if (isQuestion) {
        questions.push({from, to: from + Math.min(time, LONGEST_MS)})
        news.ask(pause(time).then(() => { if (fails) throw new Error('no') })).catch(() => {})
      } else {
        takes = time
        void news.fetch(SYNC).then(() => heard.push({ready: from + time, at: Date.now()}))
      }
    }
    await vi.advanceTimersByTimeAsync(200_000)
    expect(heard).toHaveLength(steps.filter(({isQuestion}) => !isQuestion).length)
    // Those that were out when the news were here. What begins in the same millisecond may count or not.
    for (const {ready, at} of heard) {
      const until = (out: typeof questions) => Math.max(ready, ...out.map(({to}) => to))
      expect(at).toBeGreaterThanOrEqual(until(questions.filter(({from, to}) => from < ready && to > ready)))
      expect(at).toBeLessThanOrEqual(until(questions.filter(({from, to}) => from <= ready && to >= ready)))
    }
  } finally {
    vi.useRealTimers()
  }
}))

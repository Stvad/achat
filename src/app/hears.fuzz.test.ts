// The service worker's question (public/sw/hears.js) and the page's answer (hears.ts), with whatever comes in between: somebody leaves or comes
// back, the browser stops the page, its engine ends and starts again, several questions at once, an answer that takes its time.
import {readFileSync} from 'node:fs'
import fc from 'fast-check'
import {expect, vi} from 'vitest'
import {fuzz} from '@/fuzz.testing'
import {hearWhileAsleep} from './hears'
import {stayOpen} from './stayOpen'

const ANSWERS_WITHIN_MS = 4000
type Heard = {ms?: number; hidden?: number; frozen?: number; isBusy?: boolean} | undefined

const step = fc.oneof(
  {weight: 4, arbitrary: fc.record({act: fc.constant('ask' as const), ms: fc.constantFrom(0, 5, 900, 2500)})},
  {weight: 3, arbitrary: fc.record({act: fc.constant('wait' as const), ms: fc.constantFrom(1, 700, 5000, 90_000)})},
  {weight: 5, arbitrary: fc.record({act: fc.constantFrom('leave' as const, 'return' as const, 'freeze' as const, 'resume' as const, 'start' as const, 'end' as const, 'busy' as const, 'done' as const), ms: fc.constant(0)})},
)

fuzz('each question gets what was so when the page heard it, or nothing if there was no engine then', 300, fc.asyncProperty(fc.array(step, {minLength: 3, maxLength: 25}), async steps => {
  vi.useFakeTimers({now: 1_000_000})
  let [visibilityState, travels]: [DocumentVisibilityState, number] = ['visible', 0]
  vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibilityState)
  const [open, held] = [new Set<Channel>(), [] as {name: string}[]]
  /** What a page heard, and what was so then, by the question. */
  const truth = new Map<string, {at: number; isThere: boolean; said: object}>()
  const now: {hidden?: number; frozen?: number; engine?: ReturnType<typeof hearWhileAsleep>; done?: () => void} = {}
  class Channel {
    onmessage?: (event: {data: object}) => void
    constructor() { open.add(this) }
    close() { open.delete(this) }
    postMessage(data: {asks?: string}) {
      const others = () => [...open].filter(one => one !== this)
      setTimeout(() => {
        if (data.asks) {
          const at = Date.now()
          const said = {isBusy: !!now.done, ...(now.hidden && {hidden: at - now.hidden}), ...(now.frozen && {frozen: at - now.frozen})}
          truth.set(data.asks, {at, isThere: !!now.engine, said})
        }
        others().forEach(one => one.onmessage?.({data}))
      }, travels)
    }
  }
  vi.stubGlobal('BroadcastChannel', Channel)
  vi.stubGlobal('navigator', {locks: {request: async (name: string, _: unknown, hold: () => Promise<void>) => {
    const lock = {name}
    held.push(lock)
    await hold()
    held.splice(held.indexOf(lock), 1)
  }}})
  try {
    const self = {navigator: {locks: {query: async () => ({held: [...held]})}}} as unknown as {askAchat: () => Promise<Heard>}
    for (const file of ['notes', 'hears']) new Function('self', readFileSync(`public/sw/${file}.js`, 'utf8'))(self)
    const show = (to: DocumentVisibilityState) => {
      if (visibilityState === to) return
      visibilityState = to
      now.hidden = to === 'hidden' ? Date.now() : undefined
      document.dispatchEvent(new Event('visibilitychange'))
    }
    const start = () => { now.engine ??= hearWhileAsleep({onRoomsAnswered: () => () => {}}) }
    const end = () => {
      now.engine?.stop()
      now.engine = undefined
    }
    const asked: {id: string | undefined; at: number; isKnown: boolean; heard: Promise<Heard>}[] = []
    start()
    for (const {act, ms} of steps) {
      if (act === 'wait') await vi.advanceTimersByTimeAsync(ms)
      if (act === 'leave') show('hidden')
      if (act === 'return') show('visible')
      if (act === 'freeze' || act === 'resume') {
        now.frozen = act === 'freeze' ? Date.now() : undefined
        document.dispatchEvent(new Event(act))
      }
      if (act === 'start') start()
      if (act === 'end') end()
      if (act === 'busy') now.done ??= stayOpen()
      if (act === 'done') {
        now.done?.()
        now.done = undefined
      }
      if (act === 'ask') {
        travels = ms
        const randomUUID = vi.spyOn(crypto, 'randomUUID')
        const one = {id: undefined as string | undefined, at: Date.now(), isKnown: held.length > 0, heard: self.askAchat()}
        await vi.advanceTimersByTimeAsync(0)
        one.id = randomUUID.mock.results[0]?.value as string | undefined
        randomUUID.mockRestore()
        asked.push(one)
      }
    }
    await vi.advanceTimersByTimeAsync(20_000)
    for (const {id, at, isKnown, heard} of asked) {
      const answer = await heard
      if (!isKnown) {
        expect([id, answer], 'nobody to ask').toEqual([undefined, undefined])
        continue
      }
      const {ms, ...said} = answer!
      const true_ = truth.get(id!)!
      if (ms === undefined) {
        expect(said).toEqual({})
        // Once the page had heard it, only the way back can have taken too long, or its engine ended before it heard.
        expect(true_.isThere && (true_.at - at) * 2 + 2500 < ANSWERS_WITHIN_MS, 'an answer got lost').toBe(false)
      } else {
        expect(true_.isThere).toBe(true)
        expect(ms).toBeLessThanOrEqual(ANSWERS_WITHIN_MS)
        expect(said).toEqual(true_.said)
      }
    }
    now.done?.()
    show('visible')
    now.frozen = undefined
    document.dispatchEvent(new Event('resume'))
    end()
    await vi.advanceTimersByTimeAsync(5000)
    expect([open.size, held.length], 'nothing is left open').toEqual([0, 0])
  } finally {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  }
}))

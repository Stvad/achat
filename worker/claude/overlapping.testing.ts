// Several calls to the Worker at once, whose requests to others are answered in an order that the case chooses,
// or fail.
import {createHash, createHmac, createPrivateKey, createSign, getRandomValues, randomUUID, timingSafeEqual} from 'node:crypto'
import fc from 'fast-check'
import {vi} from 'vitest'
import {createAnswers} from '@/fuzz.testing'
import type {World} from './world.testing'

/** What the Worker needs of it, but done at once: the browser's own way takes as long as it takes, and then
 *  the case alone would no longer say what comes first. */
const instantCrypto = {
  digest: async (_: string, data: Uint8Array) => new Uint8Array(createHash('sha256').update(data).digest()).buffer,
  importKey: async (_: string, key: Uint8Array) => key,
  sign: async (_: object, key: Uint8Array, data: Uint8Array) => new Uint8Array(createSign('RSA-SHA256').update(data).sign(createPrivateKey({key: Buffer.from(key), format: 'der', type: 'pkcs8'}))).buffer,
  verify: async (_: string, key: Uint8Array, signature: Uint8Array, data: Uint8Array) => timingSafeEqual(createHmac('sha256', key).update(data).digest(), signature),
}

/** Until nothing can go on without an answer. */
const settle = () => new Promise(resolve => setImmediate(resolve))

/** Which requests fail, counted from the start: refused, not heard at all, or heard but the answer gets lost. */
export interface Failing {
  after: number
  count: number
  how: 'refused' | 'unheard' | 'unanswered'
}
export const failing: fc.Arbitrary<Failing> = fc.record({after: fc.nat(14), count: fc.integer({min: 1, max: 3}), how: fc.constantFrom('refused', 'unheard', 'unanswered')})

/** Which of the open requests is answered next: any, or often the latest, so that one call gets far while the others wait. */
export const order = (constraints: fc.ArrayConstraints) => fc.array(fc.oneof({weight: 3, arbitrary: fc.constant(-1)}, {weight: 2, arbitrary: fc.nat(9)}), {...constraints, size: 'max'})

/** One call gets some steps ahead, and then another is all through before it goes on. */
export const overtaking = fc.tuple(fc.nat(9), fc.nat(16), fc.nat(9)).map(([first, steps, second]) => [first, ...Array<number>(steps).fill(-1), second, ...Array<number>(60).fill(-1)])

export const createOverlap = (world: World) => {
  const {later, answer, answerAll} = createAnswers()
  vi.stubGlobal('crypto', {subtle: instantCrypto, randomUUID, getRandomValues})
  vi.stubGlobal('fetch', world.fakeFetch)
  return {
    /** Starts them all, and answers what they ask in the order of `picks`, then the rest as it was asked. Returns
     *  the addresses that failed. */
    run: async (calls: (() => Promise<unknown>)[], picks: number[], {after, count, how}: Failing = {after: 0, count: 0, how: 'refused'}): Promise<string[]> => {
      let requests = 0
      const failed: string[] = []
      vi.stubGlobal('fetch', (url: string, init?: RequestInit) => later(async () => {
        const at = requests++
        if (at < after || at >= after + count) return world.fakeFetch(url, init)
        failed.push(url)
        if (how === 'refused') return new Response('{}', {status: 502})
        if (how === 'unanswered') await world.fakeFetch(url, init)
        throw new TypeError('Failed to fetch')
      }))
      const all = Promise.all(calls.map(call => call()))
      await settle()
      for (const pick of picks) {
        answer(pick, true)
        await settle()
      }
      await answerAll(settle)
      vi.stubGlobal('fetch', world.fakeFetch)
      await all
      return failed
    },
  }
}

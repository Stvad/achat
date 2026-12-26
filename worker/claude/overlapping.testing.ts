// Several calls to the Worker at once, whose requests to others are answered in an order that the case chooses.
import {createHash, createHmac, createPrivateKey, createSign, getRandomValues, randomUUID, timingSafeEqual} from 'node:crypto'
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
const settle = async () => { for (let i = 0; i < 3; i++) await new Promise(resolve => setImmediate(resolve)) }

export const createOverlap = (world: World) => {
  const {later, answer, answerAll} = createAnswers()
  let waits = false
  vi.stubGlobal('crypto', {subtle: instantCrypto, randomUUID, getRandomValues})
  vi.stubGlobal('fetch', (url: string, init?: RequestInit) => (waits ? later(() => world.fakeFetch(url, init)) : world.fakeFetch(url, init)))
  return {
    /** Starts them all, and answers what they ask in the order of `picks`, then the rest as it was asked. */
    run: async (calls: (() => Promise<unknown>)[], picks: number[]): Promise<void> => {
      waits = true
      const all = Promise.all(calls.map(call => call()))
      await settle()
      for (const pick of picks) {
        answer(pick, true)
        await settle()
      }
      await answerAll(settle)
      waits = false
      await all
    },
  }
}

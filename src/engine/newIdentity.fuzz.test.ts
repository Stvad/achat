// @vitest-environment node
import fc from 'fast-check'
import {afterEach, beforeEach, expect, vi} from 'vitest'
import {fuzz} from '@/fuzz.testing'
import {askAgainAfterNewIdentity} from './newIdentity'

// The engine asks for keys whenever it likes, and now and then uploads new public keys for the account. Each request and each answer takes a while. What's checked is
// what the engine needs: once it knows that the server took its keys, no answer names older ones.

const takes = fc.oneof(fc.constant(0), fc.integer({min: 1, max: 5000}))
const request = {after: fc.integer({min: 0, max: 2000}), there: takes, back: takes, body: takes}
const query = fc.record({...request, kind: fc.constant('query' as const)})
const upload = fc.record({...request, kind: fc.constantFrom('accepted' as const, 'refused' as const, 'answer lost' as const)})

beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

fuzz('an answer about keys is never older than what this device uploaded', 300, fc.asyncProperty(fc.array(fc.oneof({weight: 2, arbitrary: query}, upload), {minLength: 2, maxLength: 12}), async story => {
  const sleep = (ms: number) => new Promise<void>(resolve => { setTimeout(resolve, ms) })
  let [onServer, known, open] = [0, 0, 0]
  const older: number[] = []
  const server = (async (_url, init) => {
    const {there, back, body, kind} = JSON.parse(init!.body as string) as (typeof story)[number]
    await sleep(there)
    if (kind === 'accepted' || kind === 'answer lost') onServer++
    const names = onServer
    await sleep(back)
    if (kind === 'answer lost') throw new TypeError('no connection')
    // The answer begins, and takes a while to its end.
    const text = new ReadableStream({start: async controller => {
      await sleep(body)
      controller.enqueue(new TextEncoder().encode(String(names)))
      controller.close()
    }})
    return new Response(text, {status: kind === 'refused' ? 401 : 200})
  }) as typeof fetch
  const ask = askAgainAfterNewIdentity(server)
  for (const {after, ...what} of story) {
    await vi.advanceTimersByTimeAsync(after)
    const isQuery = what.kind === 'query'
    open++
    void ask(`https://hs.example/_matrix/client/v3/keys/${isQuery ? 'query' : 'device_signing/upload'}`, {method: 'POST', body: JSON.stringify(what)}).then(async answer => {
      const names = Number(await answer.text())
      if (isQuery && names < known) older.push(names)
      else if (answer.ok) known = Math.max(known, names)
    }, () => {}).finally(() => open--)
  }
  await vi.advanceTimersByTimeAsync(200_000)
  expect({open, older}).toEqual({open: 0, older: []})
}))

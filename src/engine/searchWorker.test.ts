import {expect, it, vi} from 'vitest'
import {holdLifeline} from './lifeline'

const did = vi.hoisted(() => [] as string[])
vi.mock('./generated/sable_search_worker.js', () => ({default: async () => void did.push('loaded'), serve: async (port: string) => void did.push(`serves ${port}`)}))

it('serves the engine that it’s for, and ends when that is gone', async () => {
  /** What frees each lock, as the browser does when a worker is gone. */
  const held = new Map<string, {freed: Promise<void>; free: () => void}>()
  vi.stubGlobal('navigator', {locks: {request: async (name: string, act: () => unknown) => {
    await held.get(name)?.freed
    const {promise: freed, resolve: free} = Promise.withResolvers<void>()
    held.set(name, {freed, free})
    await act()
    free()
  }}})
  vi.stubGlobal('close', () => did.push('ended'))
  const [lifeline, others] = [await holdLifeline(), await holdLifeline()]
  await import('./searchWorker')
  await (self.onmessage as unknown as (event: object) => Promise<void>)({data: {port: 'the engine', lifeline}})
  held.get(others)!.free()
  await new Promise(resolve => setImmediate(resolve))
  expect(did).toEqual(['loaded', 'serves the engine'])
  held.get(lifeline)!.free()
  await vi.waitFor(() => expect(did.at(-1)).toBe('ended'))
  vi.unstubAllGlobals()
})

it('doesn’t stay without a word if the browser can’t say when the engine is gone', async () => {
  const refused = new Error('No locks')
  vi.stubGlobal('navigator', {locks: {request: async () => { throw refused }}})
  const thrown = vi.fn()
  vi.stubGlobal('setTimeout', (act: () => void) => { try { act() } catch (error) { thrown(error) } })
  await import('./searchWorker')
  await (self.onmessage as unknown as (event: object) => Promise<void>)({data: {port: 'the engine', lifeline: 'gone'}})
  vi.unstubAllGlobals()
  expect(thrown, 'the page hears of it, and has the worker replaced').toHaveBeenCalledExactlyOnceWith(refused)
})

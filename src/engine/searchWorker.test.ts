import {expect, it, vi} from 'vitest'

const did = vi.hoisted(() => [] as string[])
vi.mock('./generated/sable_search_worker.js', () => ({default: async () => void did.push('loaded'), serve: async () => void did.push('opened')}))

it('opens the index only once it has taken the place of the worker before, and ends when another one takes its own', async () => {
  let replaced: (error: Error) => void = () => {}
  vi.stubGlobal('navigator', {locks: {
    query: async () => ({held: []}),
    request: (name: string, {steal}: LockOptions, hold: () => Promise<void>) => {
      did.push(`${name} ${steal}`)
      void hold()
      return new Promise((_, reject) => { replaced = reject })
    },
  }})
  vi.stubGlobal('close', () => did.push('ended'))
  await import('./searchWorker')
  await (self.onmessage as unknown as (event: object) => Promise<void>)({data: 'port'})
  expect(did).toEqual(['achat-search true', 'loaded', 'opened'])
  replaced(new DOMException('Stolen', 'AbortError'))
  await vi.waitFor(() => expect(did.at(-1)).toBe('ended'))
  vi.unstubAllGlobals()
})

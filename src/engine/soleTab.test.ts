import {afterEach, expect, it, vi} from 'vitest'
import {claimTab} from './soleTab'

afterEach(() => vi.unstubAllGlobals())

it('gives the claim up only after the engine has ended', async () => {
  let held = true
  vi.stubGlobal('navigator', {locks: {request: async (_name: string, _options: object, hold: () => Promise<void>) => {
    await hold()
    held = false
  }}})
  const ended = Promise.withResolvers<void>()
  await claimTab(() => ended.promise)
  const other = new BroadcastChannel('achat-client')
  other.postMessage('hand over')
  await new Promise(resolve => setTimeout(resolve, 30))
  expect(held).toBe(true)
  ended.resolve()
  await vi.waitFor(() => expect(held).toBe(false))
  other.close()
})

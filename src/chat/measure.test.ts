import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {measure} from './measure'

beforeEach(() => void vi.useFakeTimers())
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

it('gives up on a recording that never says how long it is, and lets go of it', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  const revoke = vi.spyOn(URL, 'revokeObjectURL')
  const measuring = measure(new Blob(['stuck'], {type: 'audio/ogg'}))
  await vi.advanceTimersByTimeAsync(9000)
  expect(revoke).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(2000)
  expect(await measuring).toMatchObject({duration_ms: null, thumbnail: null})
  expect(revoke).toHaveBeenCalledOnce()
})

it('has nothing to say about other files', async () => {
  expect(await measure(new Blob(['x'], {type: 'application/zip'}))).toMatchObject({width: null, duration_ms: null})
})

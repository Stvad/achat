import {expect, it, vi} from 'vitest'
import type {ChatCore} from './core'
import {createPictures, TRY_AGAIN_MS} from './pictures'

it('asks for a picture once, and for one that couldn’t be had only after a while', async () => {
  vi.useFakeTimers()
  vi.stubGlobal('URL', {createObjectURL: () => 'blob:1', revokeObjectURL: () => {}})
  const media = vi.fn(async () => new Uint8Array())
  const {url} = createPictures({engine: {media}, onDispose: () => {}} as unknown as ChatCore)
  media.mockRejectedValueOnce(new Error('offline'))
  await expect(url('mxc://x/1')).rejects.toThrow('offline')
  await vi.advanceTimersByTimeAsync(TRY_AGAIN_MS - 1)
  await expect(url('mxc://x/1'), 'another face').rejects.toThrow('offline')
  expect(media).toHaveBeenCalledOnce()
  await vi.advanceTimersByTimeAsync(1)
  await expect(Promise.all([url('mxc://x/1'), url('mxc://x/1')])).resolves.toEqual(['blob:1', 'blob:1'])
  expect(media).toHaveBeenCalledTimes(2)
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

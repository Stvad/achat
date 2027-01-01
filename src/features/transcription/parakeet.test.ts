import {expect, it, vi} from 'vitest'
import {downloaded, removeDownload} from './parakeet'

const disk = vi.hoisted(() => ({files: 33}))
vi.mock('parakeet.wgsl', () => ({
  getModelCacheInfo: async () => ({assetCount: disk.files, sizeBytes: disk.files * 13e6}),
  deleteCachedModels: async () => { disk.files = 0 },
}))

it('takes the model off this device', async () => {
  expect(await downloaded()).toBe('all')
  await removeDownload()
  expect(await downloaded()).toBe('nothing')
})

import {afterEach, expect, it, vi} from 'vitest'
import {forgetInBackground, isInBackground, stopInBackground} from './background'

const has = (backgroundFetch?: object) => Object.defineProperty(navigator, 'serviceWorker', {value: {getRegistration: async () => ({backgroundFetch})}, configurable: true})
afterEach(() => { Reflect.deleteProperty(navigator, 'serviceWorker') })

it('ends one that takes too long only while achat is on the screen', async () => {
  const abort = vi.fn(async () => true)
  has({get: async () => ({result: '', abort})})
  const visible = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
  expect([await isInBackground('mxc://x/one', true), abort.mock.calls.length]).toEqual([true, 0])
  visible.mockReturnValue('visible')
  expect([await isInBackground('mxc://x/one'), abort.mock.calls.length]).toEqual([true, 0])
  expect([await isInBackground('mxc://x/one', true), abort.mock.calls.length]).toEqual([false, 1])
  visible.mockRestore()
})

it('ends one, or all, and does nothing where the browser has no such thing', async () => {
  const ended: string[] = []
  const going = ['mxc://x/one', 'mxc://x/two', 'mxc://x/three']
  has({getIds: async () => going, get: async (id: string) => (going.includes(id) ? {result: id.endsWith('two') ? 'failure' : '', abort: vi.fn(async () => ended.push(id))} : undefined)})
  expect(await Promise.all(['mxc://x/one', 'mxc://x/two', 'mxc://x/other'].map(address => isInBackground(address))), 'only what hasn’t ended').toEqual([true, false, false])
  await stopInBackground('mxc://x/two')
  await stopInBackground('mxc://x/other')
  expect(ended).toEqual(['mxc://x/two'])
  await forgetInBackground()
  expect(ended).toEqual(['mxc://x/two', ...going])
  has()
  await stopInBackground('mxc://x/one')
  await forgetInBackground()
  Reflect.deleteProperty(navigator, 'serviceWorker')
  await forgetInBackground()
  expect(ended.length).toBe(4)
})

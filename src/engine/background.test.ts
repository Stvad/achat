import {afterEach, expect, it, vi} from 'vitest'
import {forgetInBackground, isInBackground, stopInBackground} from './background'

const has = (backgroundFetch?: object) => Object.defineProperty(navigator, 'serviceWorker', {value: {getRegistration: async () => ({backgroundFetch})}, configurable: true})
afterEach(() => { Reflect.deleteProperty(navigator, 'serviceWorker') })

it('ends one, or all, and does nothing where the browser has no such thing', async () => {
  const ended: string[] = []
  const going = ['mxc://x/one', 'mxc://x/two', 'mxc://x/three']
  has({getIds: async () => going, get: async (id: string) => (going.includes(id) ? {result: id.endsWith('two') ? 'failure' : '', abort: vi.fn(async () => ended.push(id))} : undefined)})
  expect(await Promise.all(['mxc://x/one', 'mxc://x/two', 'mxc://x/other'].map(isInBackground)), 'only what hasn’t ended').toEqual([true, false, false])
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

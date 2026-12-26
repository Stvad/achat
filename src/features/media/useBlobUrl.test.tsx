import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {expect, it, vi} from 'vitest'
import {useBlobUrl} from './useBlobUrl'

it('tries what failed again once there’s a connection, and only that', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const load = vi.fn(async (): Promise<Blob> => { throw new Error('offline') })
  let seen: ReturnType<typeof useBlobUrl> = {}
  const Probe = () => {
    seen = useBlobUrl('photo', load)
    return null
  }
  const root = createRoot(document.createElement('div'))
  await act(async () => root.render(<Probe />))
  expect(seen.error).toBe('offline')
  load.mockClear().mockImplementation(async () => new Blob(['x']))
  const online = () => act(async () => void dispatchEvent(new Event('online')))
  await online()
  expect(seen.url).toMatch(/^blob:/)
  await online()
  expect(load).toHaveBeenCalledTimes(1)
  await act(async () => root.unmount())
  vi.unstubAllGlobals()
})

it('tries a file that failed again once something about it changed', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const load = vi.fn(async (): Promise<Blob> => { throw new Error('not there') })
  let seen: ReturnType<typeof useBlobUrl> = {}
  const Probe = ({version}: {version: string}) => {
    seen = useBlobUrl('photo', load, version)
    return null
  }
  const root = createRoot(document.createElement('div'))
  const show = (version: string) => act(async () => root.render(<Probe version={version} />))
  await show('sending')
  expect(seen.error).toBe('not there')
  const tries = load.mock.calls.length
  await show('sending')
  expect(load.mock.calls.length, 'it must not go on trying by itself').toBe(tries)
  load.mockImplementation(async () => new Blob(['x']))
  await show('sent')
  expect(seen.url).toMatch(/^blob:/)
  expect(load.mock.calls.length, 'once is enough when it works').toBe(tries + 1)
  await act(async () => root.unmount())
  vi.unstubAllGlobals()
})

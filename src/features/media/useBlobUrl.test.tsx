import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {expect, it, vi} from 'vitest'
import {useBlobUrl} from './useBlobUrl'

it('tries a file that failed again once something about it changed', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const load = vi.fn(async (): Promise<Blob> => { throw new Error('not there') })
  let seen: ReturnType<typeof useBlobUrl> = {}
  const Probe = ({version}: {version: string}) => {
    seen = useBlobUrl('photo', load, {version})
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

it('tries again once the connection is back, or when asked to', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const load = vi.fn(async (): Promise<Blob> => { throw new Error('offline') })
  let seen: ReturnType<typeof useBlobUrl> = {}
  const Probe = () => {
    seen = useBlobUrl('photo', load, {online: true})
    return null
  }
  const root = createRoot(document.createElement('div'))
  await act(async () => root.render(<Probe />))
  const tries = load.mock.calls.length
  await act(async () => void dispatchEvent(new Event('online')))
  expect(load.mock.calls.length).toBe(tries + 1)
  let fail: (error: Error) => void = () => {}
  load.mockImplementationOnce(() => new Promise((resolve, reject) => { fail = reject }))
  await act(async () => seen.retry!())
  expect(load.mock.calls.length).toBe(tries + 2)
  expect(seen, 'nobody can ask twice').toEqual({})
  await act(async () => fail(new Error('offline')))
  load.mockImplementation(async () => new Blob(['x']))
  await act(async () => void dispatchEvent(new Event('online')))
  expect(seen.url).toMatch(/^blob:/)
  await act(async () => void dispatchEvent(new Event('online')))
  expect(load.mock.calls.length, 'what is there is not loaded again').toBe(tries + 3)
  await act(async () => root.unmount())
  vi.unstubAllGlobals()
})

it('gives no address that’s gone when the same is wanted again', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const load = vi.fn(async () => new Blob(['x']))
  const seen: (string | undefined)[] = []
  const Probe = ({name}: {name: string | null}) => {
    seen.push(useBlobUrl(name, load).url)
    return null
  }
  const root = createRoot(document.createElement('div'))
  const show = (name: string | null) => act(async () => root.render(<Probe name={name} />))
  await show('photo')
  const [first] = seen.splice(0).slice(-1)
  await show(null)
  load.mockImplementation(() => new Promise(() => {}))
  await show('photo')
  expect(first).toMatch(/^blob:/)
  expect(seen).not.toContain(first)
  await act(async () => root.unmount())
  vi.unstubAllGlobals()
})

it('never loads by itself what would then play by itself', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const load = vi.fn(async (): Promise<Blob> => { throw new Error('offline') })
  const Probe = () => (useBlobUrl('video', load), null)
  const root = createRoot(document.createElement('div'))
  await act(async () => root.render(<Probe />))
  const tries = load.mock.calls.length
  await act(async () => void dispatchEvent(new Event('online')))
  expect(load.mock.calls.length).toBe(tries)
  await act(async () => root.unmount())
  vi.unstubAllGlobals()
})

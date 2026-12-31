import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import {keepNewestWorker, noteStarted, useUpdate} from './updates'

const Notice = () => useUpdate() ?? 'none'
const byVite = () => dispatchEvent(new Event('vite:preloadError'))
/** What the notice says after a part of the app couldn't be loaded. */
const afterMissingPart = async (page: () => Promise<Response>, tell = byVite) => {
  vi.stubGlobal('fetch', vi.fn(page))
  const root = createRoot(document.body.appendChild(document.createElement('div')))
  await act(async () => root.render(<Notice />))
  await act(async () => { tell() })
  const text = document.body.textContent
  await act(async () => root.unmount())
  return text
}
const pageWith = (entry: string) => async () => new Response(`<script type="module" src="${entry}"></script><div id="root"></div>`)

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubEnv('PROD', true)
  // Put together elsewhere, or the test's browser would try to run the script.
  const page = new DOMParser().parseFromString('<meta name="engine" content="e1"><script type="module" src="/assets/index-old.js"></script>', 'text/html')
  vi.spyOn(document, 'querySelector').mockImplementation(selector => page.querySelector(selector))
  document.body.replaceChildren()
})
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

it('notices a new version as soon as a part of this one is missing', async () => {
  expect(await afterMissingPart(pageWith('/assets/index-new.js'))).toBe('ready')
})

it('hears of a missing part from the service worker, which sees those that Vite doesn’t load', async () => {
  const serviceWorker = new EventTarget()
  vi.stubGlobal('navigator', {serviceWorker})
  const say = (data: unknown) => () => serviceWorker.dispatchEvent(new MessageEvent('message', {data}))
  expect(await afterMissingPart(pageWith('/assets/index-new.js'), say({openRoom: '!a:x'}))).toBe('none')
  expect(await afterMissingPart(pageWith('/assets/index-new.js'), say('part-missing'))).toBe('ready')
})

it('says so only once the service worker has all of it, or can’t keep it', async () => {
  const controller = {postMessage: vi.fn()}
  const serviceWorker = Object.assign(new EventTarget(), {controller})
  vi.stubGlobal('navigator', {serviceWorker})
  expect(await afterMissingPart(pageWith('/assets/index-new.js'))).toBe('none')
  expect(controller.postMessage).toHaveBeenCalledExactlyOnceWith('keep-newest')
  const say = (here: string) => () => serviceWorker.dispatchEvent(new MessageEvent('message', {data: {here}}))
  expect(await afterMissingPart(pageWith('/assets/index-new.js'), say('/assets/index-old.js')), 'that’s this one').toBe('none')
  expect(await afterMissingPart(pageWith('/assets/index-new.js'), say('/assets/index-new.js'))).toBe('ready')
  expect(await afterMissingPart(pageWith('/assets/index-new.js'), () => serviceWorker.dispatchEvent(new MessageEvent('message', {data: 'no-room'})))).toBe('no-room')
})

it('doesn’t take being offline for a new version', async () => {
  expect(await afterMissingPart(async () => { throw new TypeError('Load failed') })).toBe('none')
  expect(await afterMissingPart(pageWith('/assets/index-old.js'))).toBe('none')
})

it('tells the service worker which version has started', async () => {
  const active = {postMessage: vi.fn()}
  vi.stubGlobal('navigator', {serviceWorker: {ready: Promise.resolve({active})}})
  noteStarted()
  await vi.waitFor(() => expect(active.postMessage).toHaveBeenCalledExactlyOnceWith({started: '/assets/index-old.js', engine: 'e1'}))
})

describe('looking for a newer service worker', () => {
  beforeEach(() => void vi.useFakeTimers())
  afterEach(() => void vi.useRealTimers())
  const HOUR = 60 * 60_000
  const comeBack = async () => {
    document.dispatchEvent(new Event('visibilitychange'))
    await vi.advanceTimersByTimeAsync(0)
  }
  const show = (state: DocumentVisibilityState) => vi.spyOn(document, 'visibilityState', 'get').mockReturnValue(state)

  it('looks a while after the start, and on coming back, but at most once an hour', async () => {
    const update = vi.fn(async () => ({}) as ServiceWorkerRegistration)
    show('visible')
    keepNewestWorker({update})
    expect(update).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(20_000)
    expect(update).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(HOUR - 1)
    await comeBack()
    expect(update).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1)
    await comeBack()
    expect(update).toHaveBeenCalledTimes(2)
  })

  it('looks again on the next return if that failed', async () => {
    const update = vi.fn(async (): Promise<ServiceWorkerRegistration> => { throw new TypeError('offline') })
    show('visible')
    keepNewestWorker({update})
    await vi.advanceTimersByTimeAsync(20_000)
    await comeBack()
    expect(update).toHaveBeenCalledTimes(2)
  })

  it('asks for nothing while nobody sees achat', async () => {
    const update = vi.fn(async () => ({}) as ServiceWorkerRegistration)
    show('hidden')
    keepNewestWorker({update})
    await vi.advanceTimersByTimeAsync(20_000)
    await comeBack()
    expect(update).not.toHaveBeenCalled()
    show('visible')
    await comeBack()
    expect(update).toHaveBeenCalledTimes(1)
  })
})

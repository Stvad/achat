import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {afterEach, expect, it, vi} from 'vitest'
import {AppProvider} from '@/app/context'
import {standIn} from '@/chat/chat.testing'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {AutomaticSwitch} from './AutomaticSwitch'
import {forgetTranscriptions} from './useTranscription'

const model = vi.hoisted(() => ({stored: 'nothing', arrive: () => {}}))
vi.mock('./parakeet', () => ({
  DOWNLOAD_MB: 405,
  whyNot: async () => null,
  downloaded: async () => model.stored,
  openParakeet: async () => ({
    prepare: () => new Promise(resolve => { model.arrive = () => { model.stored = 'all'; resolve(true) } }),
    transcribe: async () => '', dispose: () => {},
  }),
  removeDecodedSound: async () => {},
}))
afterEach(async () => {
  await forgetTranscriptions()
  vi.unstubAllGlobals()
})

it('knows that the download has finished, also when Settings was closed meanwhile', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const page = document.createElement('div')
  const root = createRoot(page)
  const chat = standIn()
  const runtime = resolveFacetRuntimeSync([])
  const show = (settings: boolean) => act(async () => root.render(<AppProvider chat={chat} runtime={runtime}>{settings && <AutomaticSwitch />}</AppProvider>))
  const buttons = () => [...page.querySelectorAll('button')].map(({textContent}) => textContent)
  await show(true)
  await act(async () => page.querySelector('button')!.click())
  await show(false)
  await show(true)
  expect(page.textContent).toContain('405 MB')
  await act(async () => model.arrive())
  await vi.waitFor(() => expect(buttons()).toEqual(['Only when I tap', 'Remove the download']))
  expect(page.textContent).not.toContain('405 MB')
  await act(async () => root.unmount())
})

import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {afterEach, expect, it, vi} from 'vitest'
import type {ChatApi} from '@/chat/api'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {AppProvider} from './context'
import {plusMenuFacet} from './extensionPoints'
import {PlusMenu} from './PlusMenu'

afterEach(() => vi.unstubAllGlobals())

it('takes a photo that’s handed over only after the text box went, such as when the room was closed meanwhile', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const onFiles = vi.fn()
  const page = document.body.appendChild(document.createElement('div'))
  const root = createRoot(page)
  const chat = {subscribe: () => () => {}, version: () => 0, threads: {here: null}} as unknown as ChatApi
  await act(async () => root.render(<AppProvider chat={chat} runtime={resolveFacetRuntimeSync(plusMenuFacet.of({id: 'photo', label: 'Photo', Icon: () => null, accept: 'image/*', onFiles}))}><PlusMenu roomId="!a" onError={() => {}} /></AppProvider>))
  const input = page.querySelector('input')!
  await act(async () => root.unmount())
  const photo = new File(['x'], 'photo.jpg')
  Object.defineProperty(input, 'files', {value: [photo]})
  input.dispatchEvent(new Event('change', {bubbles: true}))
  expect(onFiles).toHaveBeenCalledExactlyOnceWith([photo], '!a', chat)
  page.remove()
})

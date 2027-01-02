import {act} from 'react'
import {createRoot, type Root} from 'react-dom/client'
import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {AppProvider} from '@/app/context'
import {messageExtrasFacet, messageRenderersFacet} from '@/app/extensionPoints'
import type {LinkPreview, Message, QuotedPicture} from '@/chat/api'
import {standIn} from '@/chat/chat.testing'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {linkPreviewsFeature} from './linkPreviews'
import {textFeature} from './text'

const runtime = resolveFacetRuntimeSync(linkPreviewsFeature)
const [{Component: Cards}] = runtime.read(messageExtrasFacet)
const PICTURE = {roomId: '!r:x', kind: 'm.image', address: 'mxc://x/small', attachment: null, content: {source: 'mxc://x/small'}} as QuotedPicture
const preview = (over: Partial<LinkPreview> = {}): LinkPreview => ({url: 'https://example.org/post', title: 'A post', description: 'About it', picture: null, ...over})

let page: HTMLElement
let root: Root
let isNear: boolean
const load = vi.fn(async (): Promise<Blob | null> => new Blob(['x']))
const show = (...linkPreviews: LinkPreview[]) => act(async () => root.render(
  <AppProvider chat={standIn({attachments: {preview: load}})} runtime={runtime}><Cards message={{linkPreviews} as unknown as Message} /></AppProvider>))
const card = () => page.querySelector('a')!

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  isNear = true
  vi.stubGlobal('IntersectionObserver', class {
    constructor(private report: (entries: {isIntersecting: boolean}[]) => void) {}
    observe() { this.report([{isIntersecting: isNear}]) }
    disconnect() {}
  })
  vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:x')
  vi.spyOn(URL, 'revokeObjectURL').mockReturnValue()
  page = document.body.appendChild(document.createElement('div'))
  root = createRoot(page)
})
afterEach(async () => {
  await act(async () => root.unmount())
  page.remove()
  load.mockClear()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it('opens the address like a link in the text, and says where that is, whatever the words claim', async () => {
  await show(preview({url: 'https://bank.example@evil.example/login', title: '<b>bank.example</b>'}))
  expect([...card().querySelectorAll('b, span > span, small')].map(({textContent}) => textContent)).toEqual(['<b>bank.example</b>', 'About it', 'evil.example'])
  expect(['href', 'target', 'rel'].map(name => card().getAttribute(name))).toEqual(['https://bank.example@evil.example/login', '_blank', 'noreferrer noopener'])
})

it('has a place for the picture before it’s there, and keeps it if there’s none to be had', async () => {
  const {promise, resolve} = Promise.withResolvers<Blob | null>()
  load.mockReturnValueOnce(promise)
  await show(preview({picture: PICTURE}))
  const place = () => page.querySelector('.link-card-picture')
  expect([!!place(), page.querySelector('img')]).toEqual([true, null])
  await act(async () => resolve(new Blob(['x'])))
  expect(load).toHaveBeenCalledExactlyOnceWith(PICTURE)
  expect(page.querySelector('img')?.getAttribute('src')).toBe('blob:x')
  await act(async () => page.querySelector('img')!.dispatchEvent(new Event('error')))
  expect([!!place(), page.querySelector('img')]).toEqual([true, null])
  await show(preview())
  expect(place()).toBeNull()
})

it('loads no picture far from what’s on the screen', async () => {
  isNear = false
  await show(preview({picture: PICTURE}))
  expect(load).not.toHaveBeenCalled()
})

it('shows one card for each, and nothing for most messages', async () => {
  await show(preview(), preview({url: 'https://example.com/', title: '', description: ''}))
  expect([...page.querySelectorAll('a')].map(({textContent}) => textContent)).toEqual(['A postAbout itexample.org', 'example.com'])
  await show()
  expect(page.innerHTML).toBe('')
})

it('keeps no place for the time beside the last words where a card comes between them', async () => {
  const all = resolveFacetRuntimeSync(textFeature)
  const Text = all.read(messageRenderersFacet).find(({id}) => id === 'text')!.Component
  const endsInWords = async (...linkPreviews: LinkPreview[]) => {
    await act(async () => root.render(<AppProvider chat={standIn()} runtime={all}><Text message={{roomId: '!r:x', kind: 'm.text', body: 'look', content: {}, linkPreviews} as unknown as Message} /></AppProvider>))
    return page.querySelector('.text')!.hasAttribute('data-ends-in-words')
  }
  expect([await endsInWords(), await endsInWords(preview())]).toEqual([true, false])
})

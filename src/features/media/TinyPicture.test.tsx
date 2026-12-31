import {act} from 'react'
import {createRoot, type Root} from 'react-dom/client'
import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {AppProvider} from '@/app/context'
import type {Quote, QuotedPicture} from '@/chat/api'
import {standIn} from '@/chat/chat.testing'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {QuoteButton} from '../replies'

const picture = (address: string, kind = 'm.image', blurhash: string | null = null) => ({roomId: '!r:x', kind, address, attachment: {blurhash}, content: {source: address, thumbnail: null}}) as unknown as QuotedPicture
const quote = (over: Partial<Quote> = {}): Quote => ({id: '$q', state: 'known', senderName: 'Bea', text: 'Photo', picture: picture('mxc://x/lake'), trustIssue: null, ...over})
let page: HTMLElement
let root: Root
let isNear: boolean
const tiny = vi.fn(async (): Promise<Blob | null> => new Blob(['x']))
const chat = standIn({attachments: {tiny, blur: () => null}})
const runtime = resolveFacetRuntimeSync([])
const show = (shown: Quote) => act(async () => root.render(<AppProvider chat={chat} runtime={runtime}><QuoteButton roomId="!r:x" quote={shown} label="Show the original message" /></AppProvider>))
const image = () => page.querySelector('img')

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
  vi.clearAllMocks()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it('shows the picture that a quote is of beside its words, and nothing beside others', async () => {
  await show(quote())
  expect([image()?.getAttribute('src'), page.textContent, page.querySelector('svg')]).toEqual(['blob:x', 'BeaPhoto', null])
  await show(quote({picture: null}))
  expect(page.querySelector('.tiny-picture')).toBeNull()
})

it('loads it only near the visible part, and anew once it’s another one', async () => {
  isNear = false
  await show(quote())
  expect(tiny).not.toHaveBeenCalled()
  isNear = true
  await show(quote({id: '$other', picture: null}))
  await show(quote())
  await show(quote({picture: picture('mxc://x/lake')}))
  expect(tiny).toHaveBeenCalledTimes(1)
  await show(quote({picture: picture('mxc://x/boat')}))
  expect(tiny).toHaveBeenLastCalledWith(picture('mxc://x/boat'))
})

it('tries again once there’s a connection, with the smudges until then', async () => {
  tiny.mockRejectedValueOnce(new Error('offline')).mockRejectedValueOnce(new Error('offline'))
  await show(quote({picture: picture('mxc://x/lake', 'm.image', 'LEHV6nWB2yk8pyo0adR*.7kCMdnj')}))
  expect([image(), page.querySelector('.tiny-picture canvas') !== null]).toEqual([null, true])
  await act(async () => void dispatchEvent(new Event('online')))
  expect(image()).not.toBeNull()
})

it('keeps its place without one that can’t be had or shown, and says of a video that it is one', async () => {
  tiny.mockResolvedValueOnce(null)
  await show(quote({picture: picture('mxc://x/film', 'm.video')}))
  expect([image(), page.querySelector('.tiny-picture svg') !== null]).toEqual([null, true])
  await show(quote())
  await act(async () => void image()!.dispatchEvent(new Event('error')))
  expect([image(), page.querySelector('.tiny-picture') !== null]).toEqual([null, true])
})

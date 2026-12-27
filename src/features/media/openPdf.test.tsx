import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {AppProvider} from '@/app/context'
import type {ChatApi, Message} from '@/chat/api'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {mediaFeature} from '.'
import {canOpen, openPdf} from './openPdf'
import {FileMessage} from './Picture'

const file = (filename: string, mime: string | null = null, over = {}) => ({id: '1', eventId: '$1', roomId: 'a', kind: 'm.file', body: filename, attachment: {filename, mime, size: 9}, status: 'sent', ...over}) as Message
const tab = {opener: {} as unknown, location: {replace: vi.fn()}, close: vi.fn()}
let isPhone: boolean
let blobs: Blob[]
beforeEach(() => {
  isPhone = false
  blobs = []
  tab.opener = {}
  vi.stubGlobal('open', vi.fn(() => tab))
  vi.stubGlobal('matchMedia', (query: string) => ({matches: query.includes('coarse') && isPhone, addEventListener() {}, removeEventListener() {}}))
  Object.defineProperty(navigator, 'pdfViewerEnabled', {configurable: true, value: true})
  vi.spyOn(URL, 'createObjectURL').mockImplementation(blob => { blobs.push(blob as Blob); return 'blob:x' })
})
afterEach(() => {
  Reflect.deleteProperty(navigator, 'pdfViewerEnabled')
  vi.clearAllMocks()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it('offers to open what’s called a PDF, where the browser can show one', () => {
  expect([file('plan.pdf'), file('PLAN.PDF', 'text/html'), file('plan', 'application/pdf; x=y')].map(canOpen)).toEqual([true, true, true])
  expect([file('page.html', 'text/html'), file('plan.pdf.html'), file('notes.txt', 'text/plain'), file('a.pdf', null, {kind: 'm.image'}), file('a.pdf', null, {attachment: null})].map(canOpen)).toEqual([false, false, false, false, false])
  isPhone = true
  expect(canOpen(file('plan.pdf'))).toBe(false)
  isPhone = false
  Object.defineProperty(navigator, 'pdfViewerEnabled', {configurable: true, value: false})
  expect(canOpen(file('plan.pdf'))).toBe(false)
})

it.each(['application/octet-stream', 'text/html', 'image/svg+xml', ''])('opens it as a PDF and nothing else, whatever it came as: “%s”', async type => {
  await openPdf(async () => new Blob(['%PDF-1.4 <script>'], {type}))
  expect(blobs.map(blob => blob.type)).toEqual(['application/pdf'])
  expect([tab.location.replace.mock.calls, tab.opener, tab.close.mock.calls.length]).toEqual([[['blob:x']], null, 0])
})

it.each(['<script>alert(1)</script>', ' %PDF-1.4', '%PDF', ''])('doesn’t open what isn’t one: “%s”', async text => {
  await expect(openPdf(async () => new Blob([text], {type: 'application/pdf'}))).rejects.toThrow('isn’t a PDF')
  expect([blobs.length, tab.location.replace.mock.calls.length, tab.close.mock.calls.length]).toEqual([0, 0, 1])
})

it('opens the tab before it loads anything, or the browser would block it, and closes it when that fails', async () => {
  const load = vi.fn(async () => {
    expect(window.open).toHaveBeenCalled()
    throw new Error('You’re offline.')
  })
  await expect(openPdf(load)).rejects.toThrow('You’re offline.')
  expect([load.mock.calls.length, tab.close.mock.calls.length]).toEqual([1, 1])
  vi.stubGlobal('open', () => null)
  await expect(openPdf(load)).rejects.toThrow('didn’t let achat')
  expect(load).toHaveBeenCalledTimes(1)
})

it('stands beside “Save”, and says why it didn’t work', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const chat = {subscribe: () => () => {}, version: () => 0, media: async () => new Blob(['<script>']), threads: {here: null}} as unknown as ChatApi
  const page = document.body.appendChild(document.createElement('div'))
  const root = createRoot(page)
  const show = (message: Message) => act(async () => root.render(<AppProvider chat={chat} runtime={resolveFacetRuntimeSync(mediaFeature)}><FileMessage message={message} /></AppProvider>))
  const names = () => [...page.querySelectorAll('button')].map(button => button.getAttribute('aria-label') ?? button.textContent)
  await show(file('notes.txt'))
  expect(names()).toEqual(['Save notes.txt'])
  await show(file('plan.pdf'))
  expect(names()).toEqual(['Save plan.pdf', 'Open plan.pdf'])
  await act(async () => page.querySelectorAll('button')[1].click())
  expect(page.querySelector('[role=alert]')!.textContent).toContain('isn’t a PDF')
  await act(async () => root.unmount())
  page.remove()
})

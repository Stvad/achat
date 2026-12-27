import {act} from 'react'
import {createRoot, type Root} from 'react-dom/client'
import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import type {ChatApi, RoomSummary} from '@/chat/api'
import {createDevice} from '@/chat/drafts.testing'

const room = (id: string, more: Partial<RoomSummary> = {}) => ({id, name: `Room ${id}`, encrypted: true, invited: false, preview: 'hello', lastActivity: 0, ...more}) as RoomSummary
const sendText = vi.fn()
const send = vi.fn()
const chat = {
  subscribe: () => () => {}, version: () => 0, ready: () => true, sendText,
  rooms: () => [room('a'), room('b', {encrypted: false}), room('c', {invited: true}), room('d', {lowPriority: true})],
  attachments: {location: {look: async () => 'none'}, send},
} as unknown as ChatApi

let kept: FormData | null
let root: Root
let page: HTMLElement
let stagingOf: typeof import('../media/staging').stagingOf

/** With fresh modules, because what was shared is read once for each page. */
const open = async () => {
  vi.resetModules()
  const {AppProvider, useDraft} = await import('@/app/context')
  const {noticesFacet, screensFacet} = await import('@/app/extensionPoints')
  const {resolveFacetRuntimeSync} = await import('@/facets/facet.js')
  const {shareTargetFeature} = await import('.');
  ({stagingOf} = await import('../media/staging'))
  const Draft = () => <output>{useDraft('a').text}</output>
  const runtime = resolveFacetRuntimeSync(shareTargetFeature)
  const [Screen, Notice] = [runtime.read(screensFacet)[0].Component, runtime.read(noticesFacet)[0].Component]
  await act(async () => root.render(<AppProvider chat={chat} runtime={runtime}><section><Screen argument={null} /></section><aside><Notice /></aside><Draft /></AppProvider>))
}
const press = (name: string, within = 'section') => act(async () => {
  [...page.querySelectorAll<HTMLButtonElement>(`${within} button`)].find(({textContent}) => textContent!.includes(name))!.click()
})

beforeEach(() => {
  Object.assign(chat, {drafts: createDevice().reopen()})
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('caches', {match: async () => kept && {formData: async () => kept}, delete: async () => { kept = null }})
  kept = new FormData()
  location.hash = '#/screen/share'
  page = document.body.appendChild(document.createElement('div'))
  root = createRoot(page)
})
afterEach(async () => {
  await act(async () => root.unmount())
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

it('puts shared text into the text box of the conversation picked, and sends nothing', async () => {
  kept!.set('text', 'https://maps.example/x')
  await open()
  expect(page.querySelector('.shared')!.textContent).toContain('https://maps.example/x')
  expect([...page.querySelectorAll('.pick')].map(({textContent}) => textContent)).toEqual([expect.stringContaining('hello'), expect.stringContaining('Not encrypted'), expect.stringContaining('Room d')])
  await press('Room a')
  expect(page.querySelector('output')!.textContent).toBe('https://maps.example/x')
  expect(location.hash).toBe('#/room/a')
  expect(sendText).not.toHaveBeenCalled()
  expect(kept, 'nothing stays behind on the device').toBeNull()
  expect(page.querySelector('aside')!.textContent).toBe('')
})

it('offers shared files for sending there, with the text as their caption', async () => {
  kept!.set('text', 'by the lake')
  kept!.append('files', new File(['1'], 'one.jpg'))
  kept!.append('files', new File(['2'], 'two.pdf'))
  await open()
  expect(page.querySelector('.shared')!.textContent).toContain('2 files: one.jpg, two.pdf')
  await press('Room a')
  const {items, caption} = stagingOf(chat).of('a')
  expect([items.map(({file}) => file.name), caption]).toEqual([['one.jpg', 'two.pdf'], 'by the lake'])
  expect(send).not.toHaveBeenCalled()
  expect(page.querySelector('output')!.textContent).toBe('')
})

it('keeps the first copy of a shared file until it has gone out, if it’s too big for a second one', async () => {
  kept!.append('files', new File(['1'], 'film.mp4'))
  vi.spyOn(File.prototype, 'size', 'get').mockReturnValue(200_000_000)
  await open()
  await press('Room a')
  expect(stagingOf(chat).of('a').items.length).toBe(1)
  expect(page.querySelector('aside')!.textContent, 'it isn’t offered a second time').toBe('')
  expect(kept, 'achat could close').not.toBeNull()
  await act(() => stagingOf(chat).send('a'))
  expect(kept).toBeNull()
})

it('keeps it until it’s discarded, and says so when nothing is there', async () => {
  kept!.set('text', 'words')
  await open()
  await press('Discard', 'aside')
  expect(kept).toBeNull()
  expect(page.querySelector('aside')!.textContent).toBe('')
  expect(page.querySelector('section')!.textContent).toContain('nothing here to send')
})

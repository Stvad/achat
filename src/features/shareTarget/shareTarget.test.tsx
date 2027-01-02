import {act} from 'react'
import {createRoot, type Root} from 'react-dom/client'
import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import type {RoomSummary} from '@/chat/api'
import {standIn} from '@/chat/chat.testing'
import {createDevice} from '@/chat/drafts.testing'
import {createCaches} from './cache.testing'

const room = (id: string, more: Partial<RoomSummary> = {}) => ({id, name: `Room ${id}`, encrypted: true, invited: false, preview: 'hello', lastActivity: 0, ...more}) as RoomSummary
const sendText = vi.fn()
const send = vi.fn()
const chat = standIn({
  sendText,
  rooms: () => [room('a'), room('b', {encrypted: false}), room('c', {invited: true}), room('d', {lowPriority: true})],
  attachments: {refusal: async () => null, smallerPhotos: async () => null, location: {look: async () => 'none', isKept: async () => false}, send},
})

/** What was shared, by its key. */
const kept = new Map<string, FormData>()
let newest: FormData
let device: ReturnType<typeof createDevice>
let root: Root
let page: HTMLElement
let stagingOf: typeof import('../media/staging').stagingOf

/** With fresh modules, because what was shared is read once for each page. */
const open = async (argument: string | null = null) => {
  vi.resetModules()
  const {AppProvider, useDraft} = await import('@/app/context')
  const {noticesFacet, screensFacet} = await import('@/app/extensionPoints')
  const {resolveFacetRuntimeSync} = await import('@/facets/facet.js')
  const {shareTargetFeature} = await import('.');
  ({stagingOf} = await import('../media/staging'))
  const Draft = () => <output>{useDraft('a').text}</output>
  const runtime = resolveFacetRuntimeSync(shareTargetFeature)
  const [Screen, Notice] = [runtime.read(screensFacet)[0].Component, runtime.read(noticesFacet)[0].Component]
  await act(async () => root.render(<AppProvider chat={chat} runtime={runtime}><section><Screen argument={argument} /></section><aside><Notice /></aside><Draft /></AppProvider>))
}
const press = (name: string, within = 'section') => act(async () => {
  [...page.querySelectorAll<HTMLButtonElement>(`${within} button`)].find(({textContent}) => textContent!.includes(name))!.click()
})

beforeEach(() => {
  device = createDevice()
  Object.assign(chat, {drafts: device.reopen()})
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  kept.clear()
  vi.stubGlobal('caches', createCaches(kept))
  kept.set('/share/2', newest = new FormData())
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
  newest.set('text', 'https://maps.example/x')
  await open()
  expect(page.querySelector('.shared')!.textContent).toContain('https://maps.example/x')
  expect([...page.querySelectorAll('.pick')].map(({textContent}) => textContent)).toEqual([expect.stringContaining('hello'), expect.stringContaining('Not encrypted'), expect.stringContaining('Room d')])
  await press('Room a')
  expect(page.querySelector('output')!.textContent).toBe('https://maps.example/x')
  expect(location.hash).toBe('#/room/a')
  expect(sendText).not.toHaveBeenCalled()
  expect(kept.size, 'nothing stays behind on the device').toBe(0)
  expect(page.querySelector('aside')!.textContent).toBe('')
})

it('offers shared files for sending there, with the text as their caption', async () => {
  newest.set('text', 'by the lake')
  newest.append('files', new File(['1'], 'one.jpg'))
  newest.append('files', new File(['2'], 'two.pdf'))
  await open()
  expect(page.querySelector('.shared')!.textContent).toContain('2 files: one.jpg, two.pdf')
  await press('Room a')
  const {items, caption} = stagingOf(chat).of('a')
  expect([items.map(({file}) => file.name), caption]).toEqual([['one.jpg', 'two.pdf'], 'by the lake'])
  expect(send).not.toHaveBeenCalled()
  expect(page.querySelector('output')!.textContent).toBe('')
})

it('keeps the first copy of a shared file until it has gone out, if it’s too big for a second one', async () => {
  newest.append('files', new File(['1'], 'film.mp4'))
  vi.spyOn(File.prototype, 'size', 'get').mockReturnValue(200_000_000)
  await open()
  await press('Room a')
  expect(stagingOf(chat).of('a').items.length).toBe(1)
  expect(page.querySelector('aside')!.textContent, 'it isn’t offered a second time').toBe('')
  expect(kept.size, 'achat could close').toBe(1)
  await act(() => stagingOf(chat).send('a'))
  await vi.waitFor(() => expect(kept.size).toBe(0))
})

it('keeps it until it’s discarded, and says so when nothing is there', async () => {
  newest.set('text', 'words')
  await open()
  await press('Discard', 'aside')
  expect(kept.size).toBe(0)
  expect(page.querySelector('aside')!.textContent).toBe('')
  expect(page.querySelector('section')!.textContent).toContain('nothing here to send')
})

it('goes on offering the one shared before', async () => {
  newest.set('text', 'the newer one')
  kept.clear()
  kept.set('/share/1', new FormData()).set('/share/2', newest)
  kept.get('/share/1')!.append('files', new File(['1'], 'lake.jpg'))
  await open()
  expect(page.querySelector('.shared')!.textContent).toContain('the newer one')
  expect(page.querySelector('aside')!.textContent).toContain('the newer one (and 1 more)')
  await press('Room a')
  expect([...kept.keys()]).toEqual(['/share/1'])
  expect(page.querySelector('aside')!.textContent).toContain('lake.jpg')
})

it('leaves shared files on the device until they’re somewhere else', async () => {
  newest.append('files', new File(['1'], 'one.jpg'))
  device.fill()
  await open()
  await press('Room a')
  const staging = stagingOf(chat)
  await vi.waitFor(() => expect(staging.of('a').items[0].unkept).toBe('device'))
  expect(kept.size).toBe(1)
  expect(page.querySelector('aside')!.textContent, 'offering it twice would be confusing').toBe('')
  await act(async () => staging.clear('a'))
  await vi.waitFor(() => expect(kept.size).toBe(0))
})

it('says so when something shared couldn’t be kept, and doesn’t offer an earlier one in its place', async () => {
  newest.set('text', 'an earlier one')
  await open('not-kept')
  expect(page.querySelector('section')!.textContent).toContain('didn’t reach achat')
  expect(page.querySelector('section')!.textContent).not.toContain('an earlier one')
  expect(page.querySelector('aside')!.textContent).toContain('an earlier one')
})

it('says so when something shared can’t be read any more, and offers an earlier one only after that', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  newest.set('text', 'an earlier one')
  kept.set('/share/3', {getAll: () => { throw new Error('broken') }} as never)
  await open()
  expect(page.querySelector('section')!.textContent).toContain('can’t be read')
  expect(page.querySelector('section')!.textContent).not.toContain('an earlier one')
  expect(page.querySelector('aside')!.textContent).toContain('can’t be read')
  const choose = 'Choose a conversation'
  expect(page.querySelector('aside')!.textContent).not.toContain(choose)
  await press('OK')
  expect(location.hash).toBe('#/')
  expect([...kept.keys()]).toEqual(['/share/2'])
  for (const words of ['an earlier one', choose]) expect(page.querySelector('aside')!.textContent).toContain(words)
})

it.each(['text', 'files'])('offers it again after achat closed if its words had no room on the device (%s)', async what => {
  newest.set('text', 'long words')
  if (what === 'files') newest.append('files', new File(['1'], 'one.jpg'))
  let areKept = false
  Object.assign(chat.drafts.texts, {areKept: () => areKept})
  await open()
  await press('Room a')
  await vi.waitFor(() => expect(page.querySelector('aside')!.textContent).toBe(''))
  expect([...kept.keys()]).toEqual(['/share/2'])
  areKept = true
  await open()
  await press('Room a')
  await vi.waitFor(() => expect(kept.size).toBe(0))
})

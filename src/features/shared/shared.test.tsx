import {act} from 'react'
import {createRoot, type Root} from 'react-dom/client'
import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {AppProvider} from '@/app/context'
import type {ChatApi, SharedItem} from '@/chat/api'
import {standIn} from '@/chat/chat.testing'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {byMonth, List} from '.'
import {useShared} from './pages'

const photo = (id: number) => ({id: `$${id}`, sentAt: 0}) as SharedItem
/** What this device knows, the newest first. */
let known: SharedItem[]
let answers: (() => void)[]
let isHeld: boolean
let version = 0
/** What the chat shows. */
let messages: object[]
const listeners = new Set<() => void>()
const changed = () => listeners.forEach(listener => listener())
let chat: ChatApi
let shown: ReturnType<typeof useShared>
let root: Root
const Reads = () => {
  shown = useShared('!r:x', 'photos')
  return null
}
const show = () => act(async () => root.render(<AppProvider chat={chat} runtime={resolveFacetRuntimeSync([])}><Reads /></AppProvider>))
const learn = (items: SharedItem[]) => act(async () => {
  known = items
  version++
  changed()
})
const grow = () => act(async () => shown!.grow())
const answer = (at: number) => act(async () => answers[at]())
const upTo = (count: number) => Array.from({length: count}, (_, i) => photo(count - i))

beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  known = upTo(200)
  answers = []
  isHeld = false
  messages = []
  chat = standIn({
    subscribe: (listener: () => void) => { listeners.add(listener); return () => listeners.delete(listener) }, version: () => version, messages: () => messages, search: {index: () => ({messages: version})},
    shared: {list: async (_room: string, _kind: string, limit: number) => {
      const now = {items: known.slice(0, limit), more: known.length > limit}
      if (isHeld) await new Promise<void>(resolve => answers.push(resolve))
      return now
    }},
  })
  root = createRoot(document.body.appendChild(document.createElement('div')))
})
afterEach(async () => {
  await act(async () => root.unmount())
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

it('reads twice as many for each wish, however often that’s said meanwhile', async () => {
  known = upTo(300)
  await show()
  expect(shown).toMatchObject({items: {length: 60}, more: true, depth: 60})
  await act(async () => { shown!.grow(); shown!.grow() })
  expect(shown!.items).toHaveLength(120)
  await grow()
  expect(shown!.items).toHaveLength(240)
  await grow()
  expect(shown).toMatchObject({items: {length: 300}, more: false})
})

it('shows what this device learns meanwhile, also older ones, and keeps what was read', async () => {
  known = [photo(5)]
  await show()
  await learn([photo(6), photo(5), photo(4)])
  expect(shown!.items.map(({id}) => id)).toEqual(['$6', '$5', '$4'])
  await learn(upTo(200))
  await grow()
  await learn(upTo(201))
  expect(shown).toMatchObject({items: {length: 120, 0: {id: '$201'}}})
})

it('shows each answer while newer ones are still awaited, but none after a newer one', async () => {
  isHeld = true
  known = [photo(1)]
  await show()
  await learn([photo(2)])
  await learn([photo(3)])
  await answer(0)
  expect(shown!.items[0].id).toBe('$1')
  await answer(2)
  await answer(1)
  expect(shown!.items[0].id).toBe('$3')
})

it('has the same list at once for who comes back', async () => {
  await show()
  await grow()
  await act(async () => root.unmount())
  root = createRoot(document.body.appendChild(document.createElement('div')))
  isHeld = true
  await show()
  expect(shown!.items).toHaveLength(120)
  await answer(0)
  expect(shown!.items).toHaveLength(120)
})

it('reads again a moment after the chat changed, because the engine lists it later', async () => {
  vi.useFakeTimers()
  await show()
  await act(async () => vi.advanceTimersByTime(5000))
  messages = [{}]
  version++
  await act(async () => changed())
  known = upTo(201)
  expect(shown!.items[0].id).toBe('$200')
  await act(async () => vi.advanceTimersByTime(1000))
  expect(shown!.items[0].id).toBe('$201')
})

it('says why it can’t be read, keeps what was, and tries again when asked', async () => {
  await show()
  const {list} = chat.shared
  chat.shared.list = async () => { throw new Error('No storage') }
  await grow()
  expect(shown).toMatchObject({items: {length: 60}, error: 'No storage'})
  chat.shared.list = list
  await act(async () => shown!.retry())
  expect(shown).toMatchObject({items: {length: 120}, error: null})
})

it('puts those of one month together, and the same month of another year apart', () => {
  const at = (id: string, year: number, month: number) => ({id, sentAt: new Date(year, month, 15).getTime()}) as SharedItem
  expect(byMonth([at('a', 2026, 11), at('b', 2026, 11), at('c', 2026, 10), at('d', 2025, 11)]).map(({items}) => items.map(({id}) => id))).toEqual([['a', 'b'], ['c'], ['d']])
})

it('says more of a link than its site only while the chat shows it', async () => {
  vi.stubGlobal('IntersectionObserver', class { observe() {} disconnect() {} })
  const href = 'https://example.org/they-marry'
  const link = `<a href="${href}">there</a>`
  known = [{...photo(1), eventId: '$1', roomId: '!r:x', senderName: 'Bea', attachment: null, links: [href]} as unknown as SharedItem]
  const names = async (html: unknown, eventId = '$1') => {
    messages = [{eventId, content: {html}}]
    version++
    await act(async () => changed())
    return [...document.querySelectorAll('.what')].map(({textContent}) => textContent)
  }
  await act(async () => root.render(<AppProvider chat={chat} runtime={resolveFacetRuntimeSync([])}><List roomId="!r:x" kind="links" /></AppProvider>))
  expect(await names(link, '$another')).toEqual(['example.org'])
  expect(await names(link)).toEqual(['example.org/they-marry'])
  expect(await names(`<span data-mx-spoiler>${link}</span>`)).toEqual(['example.org'])
  expect(await names('never mind')).toEqual(['example.org']) // edited, and the engine still lists it
})

it('names a document so that it can’t pass for another kind of file', async () => {
  vi.stubGlobal('IntersectionObserver', class { observe() {} disconnect() {} })
  known = ['plan\u202Efdp.exe', '\u202E', `${'a'.repeat(300)}.exe`].map((body, i) => ({...photo(i), eventId: `$${i}`, roomId: '!r:x', senderName: 'Bea', body, attachment: {filename: body}, links: []}) as unknown as SharedItem)
  await act(async () => root.render(<AppProvider chat={chat} runtime={resolveFacetRuntimeSync([])}><List roomId="!r:x" kind="files" /></AppProvider>))
  expect([...document.querySelectorAll('.what')].map(({textContent}) => textContent)).toEqual(['planfdp.exe', 'File', `${'a'.repeat(40)}…${'a'.repeat(15)}.exe`])
})

it('neither shows nor loads a photo that its sender hid', async () => {
  vi.stubGlobal('IntersectionObserver', class {
    constructor(private report: (entries: {isIntersecting: boolean}[]) => void) {}
    observe() { this.report([{isIntersecting: true}]) }
    disconnect() {}
  })
  const preview = vi.fn(async (item: SharedItem) => { throw new Error(item.id) })
  Object.assign(chat, {threads: {here: null}, attachments: {preview, blur: () => null}})
  const of = (id: number, kind: string, spoiler: string | null) => ({...photo(id), eventId: `$${id}`, roomId: '!r:x', kind, body: 'they-marry.jpg', senderName: 'Bea', attachment: {spoiler}}) as unknown as SharedItem
  known = [of(3, 'm.image', null), of(2, 'm.image', 'the end of the film'), of(1, 'm.video', '')]
  await act(async () => root.render(<AppProvider chat={chat} runtime={resolveFacetRuntimeSync([])}><List roomId="!r:x" kind="photos" /></AppProvider>))
  expect(new Set(preview.mock.calls.map(([{id}]) => id))).toEqual(new Set(['$3'])) // which fails, and is tried again
  const tiles = [...document.querySelectorAll('.tiles a')]
  expect(tiles.map(tile => tile.getAttribute('aria-label')!.split(',')[0])).toEqual(['Photo from Bea', 'Hidden photo from Bea', 'Hidden video from Bea'])
  expect(tiles[1].textContent).toContain('the end of the film')
  expect(tiles[1].innerHTML).not.toContain('they-marry')
})

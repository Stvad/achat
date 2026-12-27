import {act} from 'react'
import {createRoot, type Root} from 'react-dom/client'
import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {AppProvider} from '@/app/context'
import type {ChatApi, RoomSummary} from '@/chat/api'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {Send} from './Send'

const CODE = '/** @name Quiet */\nexport default () => []'
let page: HTMLElement
let root: Root
const sent = vi.fn(async (_roomId: string, _text: {body: string}) => {}) // eslint-disable-line @typescript-eslint/no-unused-vars
const closed = vi.fn()
const press = (name: string) => act(async () => [...page.querySelectorAll('button')].find(({textContent}) => textContent?.includes(name))!.click())
const show = async (source: string | null) => {
  const rooms = [{id: '!ann:x', name: 'Ann', encrypted: true}, {id: '!open:x', name: 'Open', encrypted: false}].map(room => ({lastActivity: 1, unread: 0, preview: '', picture: null, ...room})) as unknown as RoomSummary[]
  const chat = {subscribe: () => () => {}, version: () => 0, ready: () => true, rooms: () => rooms, room: (id: string) => rooms.find(room => room.id === id) ?? null, sendText: sent} as unknown as ChatApi
  await act(async () => root.render(<AppProvider chat={chat} runtime={resolveFacetRuntimeSync([])}><Send name="Quiet" load={async () => source} onClose={closed} /></AppProvider>))
}
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.clearAllMocks()
  page = document.body.appendChild(document.createElement('main'))
  root = createRoot(page)
})
afterEach(async () => {
  await act(async () => root.unmount())
  page.remove()
  location.hash = ''
  vi.unstubAllGlobals()
})

it('sends exactly what it showed, and only once somebody said so', async () => {
  await show(CODE)
  await press('Ann')
  const shown = page.querySelector('pre')!.textContent
  expect(shown).toContain(CODE)
  expect(page.textContent).toContain('This is sent to “Ann”, and nothing else. Everyone there can read it.')
  await press('Another conversation')
  await press('Open')
  expect(page.textContent).toContain('It isn’t encrypted')
  expect(sent).not.toHaveBeenCalled()
  await press('Send')
  expect(sent.mock.calls).toEqual([['!open:x', {body: shown}]])
  expect(closed).toHaveBeenCalledOnce()
  expect(decodeURIComponent(location.hash)).toContain('!open:x')
})

it.each([['isn’t on this device', null, 'hasn’t arrived'], ['has no name', 'export default 1', 'no name'], ['is too long', `${CODE}\n//${'x'.repeat(15_000)}`, 'too long']])('says so if its code %s, and sends nothing', async (_, source, why) => {
  await show(source)
  await press('Ann')
  expect(page.querySelector('[role=alert]')!.textContent).toContain(why)
  expect(page.querySelector<HTMLButtonElement>('button.primary')!.disabled).toBe(true)
})

import {act} from 'react'
import {createRoot, type Root} from 'react-dom/client'
import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import type {ChatApi} from '@/chat/api'
import {createDevice} from '@/chat/drafts.testing'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {AppProvider, useChatData} from './context'

let page: HTMLElement
let root: Root
let version: number
let names: Record<string, string>
const listeners = new Set<() => void>()
const chat = {
  subscribe: (listener: () => void) => {
    listeners.add(listener)
    return () => listeners.delete(listener)
  },
  version: () => version,
  room: (id: string) => ({name: names[id]}),
  drafts: createDevice().reopen(),
} as unknown as ChatApi
const rename = (id: string, name: string) => act(async () => {
  names = {...names, [id]: name}
  version++
  listeners.forEach(listener => listener())
})
const drawn = vi.fn()
const runtime = resolveFacetRuntimeSync([])
const show = (id: string, select: (chat: ChatApi) => unknown = c => c.room(id)!.name) => {
  const Name = () => {
    const value = useChatData(select, [id])
    drawn()
    return JSON.stringify(value)
  }
  return act(async () => root.render(<AppProvider chat={chat} runtime={runtime}><Name /></AppProvider>))
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  version = 0
  names = {a: 'Dinner', b: 'Lake'}
  drawn.mockClear()
  page = document.body.appendChild(document.createElement('div'))
  root = createRoot(page)
})
afterEach(async () => {
  await act(async () => root.unmount())
  vi.unstubAllGlobals()
})

it('draws what reads from the chat again only when that changes, or a long chat would be slow', async () => {
  await show('a')
  await rename('b', 'River')
  expect(drawn).toHaveBeenCalledTimes(1)
  await rename('a', 'Lunch')
  expect(page.textContent).toBe('"Lunch"')
  expect(drawn).toHaveBeenCalledTimes(2)
})

it('takes a new object for a change', async () => {
  await show('a', c => ({...c.room('a')}))
  await rename('a', 'Lunch')
  expect(page.textContent).toBe('{"name":"Lunch"}')
  await rename('b', 'River')
  expect(drawn).toHaveBeenCalledTimes(3)
})

it('reads something else when asked to', async () => {
  const Name = ({id}: {id: string}) => useChatData(c => c.room(id)!.name, [id])
  const showName = (id: string) => act(async () => root.render(<AppProvider chat={chat} runtime={runtime}><Name id={id} /></AppProvider>))
  await showName('a')
  await showName('b')
  expect(page.textContent).toBe('Lake')
  await rename('b', 'River')
  expect(page.textContent).toBe('River')
})

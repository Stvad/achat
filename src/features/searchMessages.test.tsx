import {act} from 'react'
import {createRoot, type Root} from 'react-dom/client'
import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {AppProvider} from '@/app/context'
import {searchSectionsFacet} from '@/app/extensionPoints'
import type {ChatApi, FoundMessage} from '@/chat/api'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {searchMessagesFeature} from './searchMessages'

const runtime = resolveFacetRuntimeSync([searchMessagesFeature])
const [{Component: Results}] = runtime.read(searchSectionsFacet)

type Page = {found: FoundMessage[]; more: boolean}
const pageOf = (...bodies: string[]): Page => ({
  more: true,
  found: bodies.map(body => ({id: body, roomId: '!r:x', roomName: 'Room', senderName: 'Bea', body, sentAt: 0, matched: []})),
})

let root: Root
let page: HTMLElement
let answers: {text: string; skip?: number; answer: (page: Page) => void}[]
let messages = 1
let version = 0
const listeners = new Set<() => void>()
const chat = {
  subscribe: (listener: () => void) => {
    listeners.add(listener)
    return () => listeners.delete(listener)
  },
  version: () => version,
  search: {
    index: () => ({reach: 'still-reading', messages}),
    messages: (text: string, {skip}: {skip?: number}) => new Promise<Page>(answer => answers.push({text, skip, answer})),
  },
} as unknown as ChatApi

/** React runs effects at the end of an act, so what waits for one needs its own. */
const settle = () => act(() => vi.advanceTimersByTimeAsync(1000))
const search = async (query: string) => {
  await act(async () => root.render(<AppProvider chat={chat} runtime={runtime}><Results query={query} /></AppProvider>))
  await settle()
}
const answer = (at: number, ...bodies: string[]) => act(async () => answers[at].answer(pageOf(...bodies)))
const indexMore = async () => {
  await act(async () => {
    messages++
    version++
    listeners.forEach(listener => listener())
  })
  await settle()
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.useFakeTimers()
  answers = []
  page = document.body.appendChild(document.createElement('div'))
  root = createRoot(page)
})
afterEach(async () => {
  await act(async () => root.unmount())
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

it('shows the answer to the last search, whichever comes back last', async () => {
  await search('ann')
  await search('bea')
  await answer(1, 'from bea')
  await answer(0, 'from ann')
  expect(page.textContent).toContain('from bea')
  expect(page.textContent).not.toContain('from ann')
})

it('looks again when more messages can be searched, but not under someone reading further pages', async () => {
  await search('lake')
  await answer(0, 'the lake')
  await indexMore()
  await answer(1, 'an older lake', 'the lake')
  expect(page.textContent).toContain('an older lake')
  await act(async () => page.querySelector<HTMLButtonElement>('button.chip')!.click())
  expect(answers[2].skip).toBe(2)
  await answer(2, 'the oldest lake')
  await indexMore()
  expect(answers).toHaveLength(3)
  expect(page.textContent).toContain('the oldest lake')
})

import {act, type ComponentType} from 'react'
import {createRoot, type Root} from 'react-dom/client'
import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {AppProvider} from '@/app/context'
import {searchSectionsFacet} from '@/app/extensionPoints'
import type {SearchPage} from '@/chat/api'
import {standIn} from '@/chat/chat.testing'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {searchMessagesFeature} from './searchMessages'

const runtime = resolveFacetRuntimeSync([searchMessagesFeature])
const Results: ComponentType<{query: string; roomId?: string}> = runtime.read(searchSectionsFacet)[0].Component

const pageOf = (...bodies: string[]): SearchPage => ({
  more: () => new Promise(answer => further.push(answer)),
  found: bodies.map(body => ({id: body, roomId: '!r:x', roomName: 'Room', from: null, body, sentAt: 0, matched: []})),
})

let root: Root
let page: HTMLElement
let answers: ((page: SearchPage) => void)[]
/** For the next pages. */
let further: ((page: SearchPage) => void)[]
let changes = 1
let known = true
let version = 0
const listeners = new Set<() => void>()
const chat = standIn({
  subscribe: (listener: () => void) => {
    listeners.add(listener)
    return () => listeners.delete(listener)
  },
  version: () => version,
  search: {
    index: () => (known ? {reach: 'everything', messages: 1, changes} : null),
    messages: () => new Promise<SearchPage>(answer => answers.push(answer)),
  },
})

/** React runs effects at the end of an act, so what waits for one needs its own. */
const settle = () => act(() => vi.advanceTimersByTimeAsync(1000))
const search = async (query: string, roomId?: string) => {
  await act(async () => root.render(<AppProvider chat={chat} runtime={runtime}><Results query={query} roomId={roomId} /></AppProvider>))
  await settle()
}
const answer = (at: number, ...bodies: string[]) => act(async () => answers[at](pageOf(...bodies)))
const moreResults = () => act(async () => page.querySelector<HTMLButtonElement>('button.chip')!.click())
const indexMore = async () => {
  await act(async () => {
    changes++
    version++
    listeners.forEach(listener => listener())
  })
  await settle()
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.useFakeTimers()
  answers = []
  further = []
  known = true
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

it('looks again when there may be something else, although there are as many messages as before, but not under someone reading further pages', async () => {
  await search('lake')
  await answer(0, 'the lake')
  await indexMore()
  await answer(1, 'an older lake', 'the lake')
  expect(page.textContent).toContain('an older lake')
  await moreResults()
  // Something new came in, which moved the others down.
  await act(async () => further[0](pageOf('the lake', 'the oldest lake')))
  await indexMore()
  expect(answers).toHaveLength(2)
  expect([...page.querySelectorAll('.words')].map(words => words.textContent)).toEqual(['an older lake', 'the lake', 'the oldest lake'])
})

it('doesn’t claim that nothing is there while the index hasn’t answered', async () => {
  known = false
  await search('lake')
  expect(page.textContent).not.toContain('may be missing')
  await answer(0)
  expect(page.textContent).toContain('may be missing')
})

it('leaves out further pages of an earlier search', async () => {
  await search('lake')
  await answer(0, 'the lake')
  await moreResults()
  await search('sea')
  await answer(1, 'the sea')
  await act(async () => further[0](pageOf('another lake')))
  expect(page.textContent).toContain('the sea')
  expect(page.textContent).not.toContain('another lake')
})

it('says which chat a message is from once for those that follow each other, and nothing about it in one chat', async () => {
  const from = (roomName: string, id: string, who: string | null) => ({...pageOf(id).found[0], roomId: `!${roomName}`, roomName, from: who})
  const found = [from('Lake house', 'one', 'Bea'), from('Lake house', 'two', 'You'), from('Bea', 'three', null), from('Lake house', 'four', 'Bea')]
  const lines = () => [...page.querySelectorAll('h4, .words')].map(({textContent}) => textContent)
  await search('lake')
  await act(async () => answers[0]({found, more: null}))
  expect(lines()).toEqual(['Lake house', 'Bea: one', 'You: two', 'Bea', 'three', 'Lake house', 'Bea: four'])
  expect([...page.querySelectorAll('a')].every(link => /^(Lake house|Bea)/.test(link.textContent))).toBe(true)
  await search('lakes')
  await act(async () => answers[1]({found: [found[0], {...found[1], roomId: '!gone', roomName: ''}], more: null}))
  expect(lines()).toEqual(['Lake house', 'Bea: one', 'A chat that isn’t in the list', 'You: two'])
  await search('lake', '!Lake house')
  await act(async () => answers[2]({found: found.slice(0, 2), more: null}))
  expect(lines()).toEqual(['Bea: one', 'You: two'])
})

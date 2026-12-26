import {act} from 'react'
import {createRoot, type Root} from 'react-dom/client'
import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {AppProvider} from '@/app/context'
import {searchSectionsFacet} from '@/app/extensionPoints'
import type {Acquaintance, ChatApi} from '@/chat/api'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {searchPeopleFeature} from './searchPeople'

const person = (name: string, roomIds: string[]): Acquaintance => ({id: `@${name}:x`, name, me: false, picture: null, roomIds})
const ROOMS: Record<string, object> = {'!dinner': {id: '!dinner', name: 'Dinner club', personId: null}, '!ann': {id: '!ann', name: 'Ann', personId: '@Ann:x'}}
const direct = vi.fn(async () => '!new')
const chat = {
  subscribe: () => () => {}, version: () => 0, ready: () => true, room: (id: string) => ROOMS[id],
  people: {met: async () => [person('Ann', ['!ann', '!dinner']), person('Kim', ['!dinner', '!left'])]},
  joining: {direct},
} as unknown as ChatApi
let page: HTMLElement
let root: Root
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  page = document.body.appendChild(document.createElement('div'))
  root = createRoot(page)
})
afterEach(async () => {
  await act(async () => root.unmount())
  vi.unstubAllGlobals()
})

const search = async (query: string) => {
  const runtime = resolveFacetRuntimeSync([searchPeopleFeature])
  const [{Component}] = runtime.read(searchSectionsFacet)
  await act(async () => root.render(<AppProvider chat={chat} runtime={runtime}><Component query={query} /></AppProvider>))
  return [...page.querySelectorAll('li')].map(row => [row.querySelector('.name')!.textContent, row.querySelector('small')!.textContent, ...[...row.querySelectorAll('.chip')].map(({textContent}) => textContent)])
}

it('says in which conversations somebody is, and leads to one with only them', async () => {
  expect(await search('kim')).toEqual([['Kim', '@Kim:x', 'Dinner club', 'Start a private chat']])
  await act(async () => page.querySelector('button')!.click())
  expect(direct).toHaveBeenCalledWith('@Kim:x')
  expect(location.hash).toContain('!new')
  expect(await search('ann'), 'a chat with only them is named after them already').toEqual([['Ann', '@Ann:x', 'Dinner club', 'Private chat']])
  expect(await search('nobody')).toEqual([])
})

it('leaves somebody alone who has gone elsewhere before the chat was there', async () => {
  let answer: (roomId: string) => void
  direct.mockReturnValueOnce(new Promise(resolve => { answer = resolve }))
  await search('kim')
  await act(async () => page.querySelector('button')!.click())
  location.hash = '#/elsewhere'
  await act(async () => answer!('!late'))
  expect(location.hash).toBe('#/elsewhere')
})

import {act} from 'react'
import {createRoot, type Root} from 'react-dom/client'
import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {AppProvider} from '@/app/context'
import type {ChatApi, Person} from '@/chat/api'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {PersonSearch} from './PersonSearch'

const person = (name: string, id = `@${name}:x`): Person => ({id, name, me: false, picture: null})
let answers: Map<string, (people: Person[]) => void>
let meet: (people: Person[]) => void
let page: HTMLElement
let root: Root
beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.useFakeTimers()
  answers = new Map()
  const chat = {
    subscribe: () => () => {}, version: () => 0, ready: () => true,
    people: {
      known: async () => [person('ann')], met: () => new Promise<Person[]>(resolve => { meet = resolve }),
      find: (text: string) => new Promise<Person[]>(resolve => answers.set(text, resolve)),
    },
    joining: {addressIn: () => null},
  } as unknown as ChatApi
  page = document.body.appendChild(document.createElement('div'))
  root = createRoot(page)
  await act(async () => root.render(<AppProvider chat={chat} runtime={resolveFacetRuntimeSync([])}><PersonSearch onPick={() => {}} /></AppProvider>))
})
afterEach(async () => {
  await act(async () => root.unmount())
  vi.useRealTimers()
  vi.unstubAllGlobals()
})
const type = (text: string) => act(async () => {
  const box = page.querySelector('input')!
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(box, text)
  box.dispatchEvent(new Event('input', {bubbles: true}))
  await vi.advanceTimersByTimeAsync(1000)
})
const answer = (text: string, ...people: Person[]) => act(async () => answers.get(text)!(people))
const offered = () => [...page.querySelectorAll('small')].map(({textContent}) => textContent)

it('shows the answer to what was typed last, whichever comes back last', async () => {
  await type('bea')
  await type('carl')
  await answer('carl', person('found', '@1:x'))
  await answer('bea', person('found', '@2:x'))
  expect(offered()).toEqual(['@1:x'])
})

it('offers whom you have chats with, then those from groups, each once', async () => {
  await act(async () => meet([person('ann'), person('kim')]))
  expect(offered()).toEqual(['@ann:x', '@kim:x'])
})

it('never moves anybody to make room for those who are found later', async () => {
  await type('bob')
  await answer('bob', person('bob', '@bob:elsewhere'))
  expect(offered()).toEqual(['@bob:elsewhere'])
  await act(async () => meet([person('bob')]))
  expect(offered()).toEqual(['@bob:elsewhere', '@bob:x'])
})

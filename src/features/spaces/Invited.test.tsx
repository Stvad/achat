import {act} from 'react'
import {createRoot, type Root} from 'react-dom/client'
import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {AppProvider} from '@/app/context'
import {Settled} from '@/app/settled'
import type {ChatApi} from '@/chat/api'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {Invited} from './Invited'

let page: HTMLElement
let root: Root
beforeEach(() => {
  vi.useFakeTimers()
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  page = document.body.appendChild(document.createElement('div'))
  root = createRoot(page)
})
afterEach(async () => {
  await act(async () => root.unmount())
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

it.each(['Decline', 'Join'])('answers only one invitation when “%s” is tapped twice', async label => {
  let version = 0
  let waiting = ['!one', '!two']
  const listeners = new Set<() => void>()
  const answer = async (id: string) => {
    waiting = waiting.filter(each => each !== id)
    version++
    listeners.forEach(tell => tell())
    return id
  }
  const [leave, join] = [vi.fn(answer), vi.fn(({address}: {address: string}) => answer(address))]
  const chat = {
    subscribe: (tell: () => void) => { listeners.add(tell); return () => listeners.delete(tell) }, version: () => version, ready: () => true,
    spaces: {invitations: () => waiting.map(id => ({id, name: id}))}, joining: {invitation: async () => null, leave, join},
  } as unknown as ChatApi
  const answered = () => leave.mock.calls.length + join.mock.calls.length
  const tap = () => act(async () => [...page.querySelectorAll('button')].find(({textContent}) => textContent === label)!.click())
  const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms))

  await act(async () => root.render(<AppProvider chat={chat} runtime={resolveFacetRuntimeSync([])}><Settled><Invited /></Settled></AppProvider>))
  await pass(1000)
  await tap()
  expect(page.textContent).toContain('!two')
  await pass(120)
  await tap()
  expect(answered()).toBe(1)
  await pass(1000)
  await tap()
  expect(answered()).toBe(2)
})

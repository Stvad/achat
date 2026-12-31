import {act} from 'react'
import {createRoot, type Root} from 'react-dom/client'
import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {AppProvider} from '@/app/context'
import {Settled} from '@/app/settled'
import {standIn} from '@/chat/chat.testing'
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
  const [leave, join] = [vi.fn(async (id: string) => void await answer(id)), vi.fn(({address}: {address: string}) => answer(address))]
  const chat = standIn({
    subscribe: (tell: () => void) => { listeners.add(tell); return () => listeners.delete(tell) }, version: () => version, spaces: {invitations: () => waiting.map(id => ({id, name: id}))}, joining: {invitation: async () => ({from: null, known: false}), leave, join},
  })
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
  const [meant, other] = label === 'Join' ? [join, leave] : [leave, join]
  expect([meant.mock.calls.length, other.mock.calls.length], `only what “${label}” says`).toEqual([2, 0])
})

it('says who invited, and shortens what they chose, so that the rooms stay in sight', async () => {
  const from = {id: '@bea:x', name: 'Bea', me: false, picture: null}
  const chat = standIn({spaces: {invitations: () => [{id: '!one', name: 'x'.repeat(4000)}]}, joining: {invitation: async () => ({from, known: false, reason: 'y'.repeat(4000)})}})
  await act(async () => root.render(<AppProvider chat={chat} runtime={resolveFacetRuntimeSync([])}><Settled><Invited /></Settled></AppProvider>))
  expect(page.textContent).toContain(`Bea (@bea:x) invited you to the space “${'x'.repeat(60)}…”`)
  expect(page.textContent).toContain('You have no conversation with them')
  expect(page.querySelector('q')!.textContent).toBe(`${'y'.repeat(200)}…`)
})

import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {AppProvider} from '@/app/context'
import {screensFacet} from '@/app/extensionPoints'
import {addressIn} from '@/chat/address'
import type {ChatApi, Person} from '@/chat/api'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {startChatFeature} from './startChat'

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.useFakeTimers() // after a second, a press doesn't count as a tap
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

it('shows somebody’s name only after a tap that has begun, or “Send a message” could move away under the finger', async () => {
  const id = '@somebody-with-a-long-name:example.org'
  let answer!: (person: Person) => void
  const chat = {
    subscribe: () => () => {}, version: () => 0, joining: {addressIn},
    people: {profile: () => new Promise<Person>(resolve => { answer = resolve })},
  } as unknown as ChatApi
  const runtime = resolveFacetRuntimeSync([startChatFeature])
  const {Component} = runtime.read(screensFacet).find(screen => screen.id === 'join')!
  const page = document.createElement('div')
  const root = createRoot(page)
  await act(async () => root.render(<AppProvider chat={chat} runtime={runtime}><Component argument={`https://matrix.to/#/${id}`} /></AppProvider>))
  const heading = () => page.querySelector('h3')!.textContent
  await act(async () => void dispatchEvent(new Event('pointerdown')))
  await act(async () => answer({id, name: 'Kim', me: false, picture: null}))
  expect(heading()).toBe(id)
  await act(async () => void dispatchEvent(new Event('pointercancel')))
  expect(heading()).toBe('Kim')
  await act(async () => root.unmount())
})

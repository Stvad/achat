import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {AppProvider} from '@/app/context'
import {panelsFacet} from '@/app/extensionPoints'
import type {ChatApi, RoomPerson, RoomSummary} from '@/chat/api'
import {createDevice} from '@/chat/drafts.testing'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {peopleFeature} from './people'

beforeEach(() => void vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true))
afterEach(() => void vi.unstubAllGlobals())

it('lets “Leave this room” stay where it is during a tap, however late the people arrive', async () => {
  const room = {id: '!r', name: 'Garden', topic: '', picture: null, personId: null, invited: false, notify: 'all', encrypted: true} as unknown as RoomSummary
  const {promise: people, resolve: arrive} = Promise.withResolvers<readonly RoomPerson[]>()
  const chat = {
    subscribe: () => () => {}, version: () => 0, room: () => room, rooms: () => [room], drafts: createDevice().reopen(), identities: {of: () => null}, replaced: {before: () => null}, threads: {here: null},
    people: {watch: () => () => {}, inRoom: () => people, banned: async () => []}, roomSettings: {allowed: async () => ({change: true, invite: true, unban: () => false})},
  } as unknown as ChatApi
  const runtime = resolveFacetRuntimeSync(peopleFeature)
  const About = runtime.read(panelsFacet).find(({id}) => id === 'about')!.Component
  const page = document.body.appendChild(document.createElement('div'))
  const root = createRoot(page)
  await act(async () => root.render(<AppProvider chat={chat} runtime={runtime}><About roomId="!r" argument={null} onClose={() => {}} /></AppProvider>))
  const above = () => page.querySelector('.leave')!.previousElementSibling!.textContent
  const happen = (type: string) => act(async () => { window.dispatchEvent(new Event(type)); await new Promise(resolve => setTimeout(resolve)) })
  await happen('pointerdown')
  await act(async () => arrive([{id: '@mika:x', name: 'Mika', picture: null, me: false, invited: false, banned: false, role: null, level: 0}]))
  expect(above()).toBe('Loading…')
  await happen('click')
  expect(above()).toContain('Mika')
  await act(async () => root.unmount())
  page.remove()
})

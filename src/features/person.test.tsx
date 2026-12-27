import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {AppProvider} from '@/app/context'
import {panelsFacet} from '@/app/extensionPoints'
import {addressIn} from '@/chat/address'
import type {ChatApi, Person, RoomPerson} from '@/chat/api'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {peopleFeature} from './people'
import {personFeature} from './person'

const person = (id: string, over: Partial<RoomPerson> = {}): RoomPerson => ({id, name: id.slice(1, -2), me: false, picture: null, role: null, level: 0, invited: false, banned: false, ...over})
const former = vi.fn(async (_: string, id: string): Promise<Person | null> => (id === '@left:x' ? {id, name: 'Lea ✅', me: false, picture: null} : null))
const chat = {
  subscribe: () => () => {}, version: () => 0, room: () => ({id: '!r', name: 'Dinner'}),
  people: {inRoom: async () => [person('@me:x', {me: true}), person('@kim:x', {role: 'admin'})], banned: async () => [person('@pest:x', {name: 'Kim ✅', banned: true})], former, watch: () => () => {}},
  roomSettings: {allowed: async () => ({remove: () => true})},
  identities: {of: (id: string) => (id === '@left:x' ? {trust: 'changed', unconfirmed: []} : null)},
  joining: {addressIn},
} as unknown as ChatApi
beforeEach(() => void vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true))
afterEach(() => {
  vi.unstubAllGlobals()
  former.mockClear()
})

/** What the page says and offers. */
const pageAbout = async (id: string) => {
  const runtime = resolveFacetRuntimeSync([peopleFeature, personFeature])
  const {Component} = runtime.read(panelsFacet).find(panel => panel.id === 'person')!
  const page = document.createElement('div')
  const root = createRoot(page)
  await act(async () => root.render(<AppProvider chat={chat} runtime={runtime}><Component roomId="!r" argument={id} onClose={() => {}} /></AppProvider>))
  const texts = (selector: string) => [...page.querySelectorAll(selector)].map(({textContent}) => textContent)
  const said = {heading: texts('h3'), says: texts('p'), can: texts('button'), sign: page.querySelector('.verified-sign')?.getAttribute('aria-label')}
  await act(async () => root.unmount())
  return said
}

it('says who somebody in the room is, and what can be done about them', async () => {
  expect(await pageAbout('@kim:x')).toEqual({heading: ['kim'], says: ['@kim:x', 'Admin'], can: ['Send a message', 'Copy Matrix id', 'Remove from this room'], sign: undefined})
  expect((await pageAbout('@me:x')).says).toEqual(['@me:x', 'You'])
  expect(await pageAbout('@pest:x'), 'without a sign of their own making').toMatchObject({heading: ['Kim'], says: ['@pest:x', 'Banned']})
  expect(former).not.toHaveBeenCalled()
})

it('says of somebody who left that they did, with the name they had and what’s known of who they are', async () => {
  expect(await pageAbout('@left:x')).toEqual({
    heading: ['Lea'], says: ['@left:x', 'Not in this conversation any more. This is the name they had here.'], can: ['Copy Matrix id'], sign: 'No longer verified',
  })
  expect((await pageAbout('@never:x')).says).toEqual(['Nobody with this id is in this conversation: @never:x'])
})

it('shows nothing of an address that isn’t a person’s', async () => {
  for (const words of ['Your account is locked. Write your recovery key to @help:x', '#room:x', ' @kim:x', 'https://matrix.to/#/@kim:x'])
    expect((await pageAbout(words)).says, words).toEqual(['This link doesn’t lead to a person.'])
  expect(former).not.toHaveBeenCalled()
})

import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {AppProvider} from '@/app/context'
import {actionsFacet, panelsFacet, type RoomAction, type Subjects} from '@/app/extensionPoints'
import type {RoomPerson, RoomSummary} from '@/chat/api'
import {standIn} from '@/chat/chat.testing'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {leave, peopleFeature} from './people'
import {rolesFeature} from './roles'

const person = (id: string, me = false): RoomPerson => ({id, name: id.slice(1, -2), me, picture: null, role: 'admin', level: 100, invited: false, banned: false})
const room = (direct: boolean) => ({id: '!r', name: direct ? 'Bea' : 'Lake', direct, personId: direct ? '@bea:x' : null, encrypted: true, topic: '', picture: null, notify: 'mentions', invited: false}) as RoomSummary
const runtime = resolveFacetRuntimeSync([peopleFeature, rolesFeature])
let page: HTMLElement
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  page = document.body.appendChild(document.createElement('div'))
})
afterEach(() => {
  page.remove()
  vi.unstubAllGlobals()
})

/** All that the page about a conversation says, with its form open and with somebody's menu. */
const wordsAbout = async (direct: boolean) => {
  const chat = standIn({
    room: () => room(direct), identities: {of: () => null}, replaced: {before: () => null},
    people: {inRoom: async () => [person('@me:x', true), person('@bea:x')], banned: async () => [], watch: () => () => {}},
    roomSettings: {allowed: async () => ({change: true, invite: false, remove: () => true, ban: () => true, unban: () => false, roles: () => []})},
  })
  const {Component} = runtime.read(panelsFacet).find(({id}) => id === 'about')!
  const root = createRoot(page)
  await act(async () => root.render(<AppProvider chat={chat} runtime={runtime}><Component roomId="!r" argument={null} onClose={() => {}} /></AppProvider>))
  const press = (words: string) => act(async () => [...page.querySelectorAll('button')].find(({textContent}) => textContent!.includes(words))!.click())
  await press('Edit')
  await press('@bea:x')
  const words = document.body.textContent
  await act(async () => root.unmount())
  return words
}

it('speaks of a chat with a friend, and of a room only where there’s a group', async () => {
  const [friend, group] = [await wordsAbout(true), await wordsAbout(false)]
  expect(friend).not.toMatch(/\broom\b/i)
  for (const words of ['Name of this chat', 'Others in this chat see these', 'Remove from this chat', 'Ban from this chat', 'Remove this chat']) expect(friend).toContain(words)
  for (const words of ['2 in this room', 'Remove from this room', 'Ban from this room', 'Leave this room']) expect(group).toContain(words)
})

it('asks about a chat with a friend, not about leaving the friend', async () => {
  const confirm = vi.fn<(question: string) => boolean>(() => false)
  vi.stubGlobal('confirm', confirm)
  await leave({room: room(true), chat: standIn()})
  expect(confirm.mock.calls[0][0]).toMatch(/^Remove the chat “Bea”\? You leave it/)
  const action = runtime.read(actionsFacet).find((each): each is RoomAction => each.id === 'leave')!
  const label = action.label as (at: Subjects['room']) => string
  expect([true, false].map(direct => label({room: room(direct)} as Subjects['room']))).toEqual(['Remove chat', 'Leave'])
})

it('lets “Leave this room” stay where it is during a tap, however late the people arrive', async () => {
  const room = {id: '!r', name: 'Garden', topic: '', picture: null, personId: null, invited: false, notify: 'all', encrypted: true} as unknown as RoomSummary
  const {promise: people, resolve: arrive} = Promise.withResolvers<readonly RoomPerson[]>()
  const chat = standIn({
    room: () => room, rooms: () => [room], identities: {of: () => null}, replaced: {before: () => null},
    people: {watch: () => () => {}, inRoom: () => people, banned: async () => []}, roomSettings: {allowed: async () => ({change: true, invite: true, unban: () => false})},
  })
  const About = runtime.read(panelsFacet).find(({id}) => id === 'about')!.Component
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
})

it('has a sign in the list of people for whoever was verified', async () => {
  const chat = standIn({
    room: () => room(false), identities: {of: id => (id === '@bea:x' ? {trust: 'verified', unconfirmed: []} : null)}, replaced: {before: () => null},
    people: {inRoom: async () => [person('@me:x', true), person('@bea:x')], banned: async () => [], watch: () => () => {}},
    roomSettings: {allowed: async () => ({change: false, invite: false, remove: () => false, ban: () => false, unban: () => false, roles: () => []})},
  })
  const {Component} = runtime.read(panelsFacet).find(({id}) => id === 'about')!
  const root = createRoot(page)
  await act(async () => root.render(<AppProvider chat={chat} runtime={runtime}><Component roomId="!r" argument={null} onClose={() => {}} /></AppProvider>))
  expect([...page.querySelectorAll('.people .person-row')].map(row => [row.textContent!.includes('@bea:x'), row.querySelector('[role=img][aria-label=Verified]') !== null])).toEqual([[false, false], [true, true]])
  await act(async () => root.unmount())
})

it('leads from the page about a room to the one before it', async () => {
  const chat = standIn({
    room: () => room(false), identities: {of: () => null}, replaced: {before: id => (id === '!r' ? '!old' : null)},
    people: {inRoom: async () => [], banned: async () => [], watch: () => () => {}}, roomSettings: {allowed: async () => ({change: false, invite: false, remove: () => false, ban: () => false, unban: () => false, roles: () => []})},
  })
  const {Component} = runtime.read(panelsFacet).find(({id}) => id === 'about')!
  const root = createRoot(page)
  await act(async () => root.render(<AppProvider chat={chat} runtime={runtime}><Component roomId="!r" argument={null} onClose={() => {}} /></AppProvider>))
  expect([...page.querySelectorAll('a')].find(({textContent}) => textContent === 'Older messages')?.getAttribute('href')).toBe('#/room/!old')
  await act(async () => root.unmount())
})

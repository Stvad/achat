import {act} from 'react'
import {createRoot, type Root} from 'react-dom/client'
import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {AppProvider} from '@/app/context'
import type {RoomPerson, SpaceRoom} from '@/chat/api'
import {standIn} from '@/chat/chat.testing'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {SpaceScreen} from './SpaceScreen'

const CLUB = {id: '!club', name: 'Club', topic: '', picture: null, roomIds: new Set(['!talk'])}
const TALK: SpaceRoom = {id: '!talk', name: 'Open talk', picture: null, people: 1, space: false, access: 'open', via: ['x']}
const person = (id: string, me = false): RoomPerson => ({id, name: id, me, picture: null, role: null, level: 0, invited: false, banned: false})
let page: HTMLElement
let root: Root
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  page = document.body.appendChild(document.createElement('div'))
  root = createRoot(page)
})
afterEach(async () => {
  await act(async () => root.unmount())
  page.remove()
  vi.unstubAllGlobals()
})
const buttons = () => [...page.querySelectorAll('button')]
const names = () => buttons().map(button => button.getAttribute('aria-label') ?? button.textContent)
const show = (mayChange: boolean, roomsIn: () => Promise<SpaceRoom[]>) => act(async () => root.render(
  <AppProvider runtime={resolveFacetRuntimeSync([])} chat={standIn({
    spaces: {list: () => [CLUB], roomsIn, allowed: async () => ({rooms: mayChange, invite: mayChange, change: mayChange})},
    people: {inRoom: async () => [person('@me:x', true), person('@bea:x')]},
  })}><SpaceScreen argument="!club" /></AppProvider>))

it('can still be left, says who’s there, and tries again when the server doesn’t say what’s in it', async () => {
  let answers = false
  await show(false, async () => {
    if (!answers) throw new Error('Not today')
    return [TALK]
  })
  expect(page.querySelector('[role=alert]')!.textContent).toBe('Not today')
  expect(page.textContent).toContain('2 in this space')
  expect(names()).toEqual(['Try again', 'Leave this space'])
  answers = true
  await act(async () => buttons()[0]!.click())
  expect(page.querySelector('[role=alert]')).toBeNull()
  expect(names()).toEqual([expect.stringContaining('Open talk'), 'Leave this space'])
})

it('offers to change what’s in it only to who may', async () => {
  const links = () => [...page.querySelectorAll('a')].map(({textContent}) => textContent)
  await show(false, async () => [TALK])
  expect([names().includes('Take Open talk out of the space'), names().includes('Edit'), links()]).toEqual([false, false, []])
  await act(async () => root.render(null))
  await show(true, async () => [TALK])
  expect([names().includes('Take Open talk out of the space'), names().includes('Edit'), links()]).toEqual([true, true, ['Invite', '+Add a room']])
})

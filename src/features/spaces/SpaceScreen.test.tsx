import {act} from 'react'
import {createRoot, type Root} from 'react-dom/client'
import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {AppProvider} from '@/app/context'
import {screensFacet} from '@/app/extensionPoints'
import {roomHref, roomListHref, screenHref} from '@/app/route'
import {typeInto} from '@/app/typing.testing'
import type {RoomPerson, RoomSummary, SpaceRoom} from '@/chat/api'
import {standIn} from '@/chat/chat.testing'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {spacesFeature} from '.'
import {ADD_ROOM, NEW_SPACE, SPACE} from './screens'

const CLUB = {id: '!club', name: 'Club', topic: '', picture: null, roomIds: new Set(['!talk'])}
const TALK: SpaceRoom = {id: '!talk', name: 'Open talk', picture: null, people: 1, space: false, access: 'open', via: ['x']}
const person = (id: string, me = false): RoomPerson => ({id, name: id, me, picture: null, role: null, level: 0, invited: false, banned: false})
const runtime = resolveFacetRuntimeSync(spacesFeature)
const [create, add, remove, rename] = [vi.fn(async () => '!new'), vi.fn(async () => {}), vi.fn(async () => {}), vi.fn(async () => {})]
const [join, leave, confirm] = [vi.fn(async ({address}: {address: string}) => address), vi.fn(async () => {}), vi.fn<(question: string) => boolean>()]
let page: HTMLElement
let root: Root
let mayChange: boolean
let roomsIn: () => Promise<SpaceRoom[]>
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('confirm', confirm)
  for (const each of [create, add, remove, rename, join, leave, confirm]) each.mockClear()
  ;[mayChange, roomsIn] = [true, async () => [TALK]]
  page = document.body.appendChild(document.createElement('div'))
  root = createRoot(page)
})
afterEach(async () => {
  await act(async () => root.unmount())
  page.remove()
  vi.unstubAllGlobals()
})
const show = async (screen: string, argument: string | null = CLUB.id) => {
  location.hash = screenHref(screen, argument ?? undefined)
  const {Component} = runtime.read(screensFacet).find(({id}) => id === screen)!
  await act(async () => root.render(<AppProvider key={Math.random()} runtime={runtime} chat={standIn({
    spaces: {list: () => [CLUB], roomsIn: () => roomsIn(), allowed: async () => ({rooms: mayChange, invite: mayChange, change: mayChange}), create, add, remove},
    people: {inRoom: async () => [person('@me:x', true), person('@bea:x')]}, joining: {join, leave}, roomSettings: {rename},
    rooms: () => [{id: '!lake', name: 'Lake house', preview: '', encrypted: true, lastActivity: 1, picture: null, personId: null} as unknown as RoomSummary],
  })}><Component argument={argument} /></AppProvider>))
}
const buttons = () => [...page.querySelectorAll('button')]
const nameOf = (button: Element) => button.getAttribute('aria-label') ?? button.textContent
const press = (words: string) => act(async () => buttons().find(button => nameOf(button).includes(words))!.click())

it('can still be left, says who’s there, and tries again when the server doesn’t say what’s in it', async () => {
  mayChange = false
  let answers = false
  roomsIn = async () => {
    if (!answers) throw new Error('Not today')
    return [TALK]
  }
  await show(SPACE)
  expect(page.querySelector('[role=alert]')!.textContent).toBe('Not today')
  expect(page.textContent).toContain('2 in this space')
  expect(buttons().map(nameOf)).toEqual(['Try again', 'Leave this space'])
  answers = true
  await press('Try again')
  expect(page.querySelector('[role=alert]')).toBeNull()
  expect(buttons().map(nameOf)).toEqual([expect.stringContaining('Open talk'), 'Leave this space'])
})

it('offers to change what’s in it only to who may', async () => {
  const offers = async (may: boolean) => {
    mayChange = may
    await show(SPACE)
    return [...buttons().map(nameOf), ...[...page.querySelectorAll('a')].map(({textContent}) => textContent)].filter(words => /^(Take|Edit|Invite|\+)/.test(words))
  }
  expect(await offers(false)).toEqual([])
  expect(await offers(true)).toEqual(['Edit', 'Take Open talk out of the space', 'Invite', '+Add a room'])
})

it('takes a room off the list after a Yes, and leaves nobody’s room', async () => {
  await show(SPACE)
  confirm.mockReturnValue(false)
  await press('Take Open talk')
  expect(confirm.mock.calls[0]![0]).toContain('The room itself stays, with everyone in it.')
  expect(remove).not.toHaveBeenCalled()
  confirm.mockReturnValue(true)
  await press('Take Open talk')
  expect(remove).toHaveBeenCalledExactlyOnceWith(CLUB.id, TALK.id)
  expect(leave).not.toHaveBeenCalled()
})

it('leaves the space after a Yes, and only that', async () => {
  await show(SPACE)
  confirm.mockReturnValue(false)
  await press('Leave this space')
  expect(confirm.mock.calls[0]![0]).toContain('You stay in its rooms.')
  expect(leave).not.toHaveBeenCalled()
  confirm.mockReturnValue(true)
  await press('Leave this space')
  expect(leave).toHaveBeenCalledExactlyOnceWith(CLUB.id)
  expect(location.hash).toBe(roomListHref)
})

it('leads into a room, and joins it first if she isn’t in it', async () => {
  await show(SPACE)
  await press('Open talk')
  expect(join).toHaveBeenCalledExactlyOnceWith({address: TALK.id, via: ['x']})
  expect(location.hash).toBe(roomHref(TALK.id))
  roomsIn = async () => [{...TALK, access: 'joined'}]
  await show(SPACE)
  await press('Open talk')
  expect(join).toHaveBeenCalledOnce()
  expect(location.hash).toBe(roomHref(TALK.id))
})

it('puts the room in that was picked', async () => {
  await show(ADD_ROOM)
  await press('Lake house')
  expect(add).toHaveBeenCalledExactlyOnceWith(CLUB.id, '!lake')
  expect(location.hash).toBe(screenHref(SPACE, CLUB.id))
})

it('makes a space with the name that was typed, and never one without', async () => {
  await show(NEW_SPACE, null)
  const make = buttons()[0]!
  const name = page.querySelector('input')!
  await act(async () => typeInto(name, '  '))
  expect(make.disabled).toBe(true)
  await act(async () => typeInto(name, ' Village '))
  await act(async () => page.querySelector('form')!.requestSubmit())
  expect(create).toHaveBeenCalledExactlyOnceWith({name: 'Village', people: []})
  expect(location.hash).toBe(screenHref(SPACE, '!new'))
})

it('gives it another name, but not an empty one', async () => {
  await show(SPACE)
  await press('Edit')
  const name = page.querySelector<HTMLInputElement>('.edit-room input')!
  await act(async () => typeInto(name, ' '))
  expect(name.checkValidity()).toBe(false)
  await act(async () => typeInto(name, 'The club'))
  expect(name.checkValidity()).toBe(true)
  await act(async () => page.querySelector('form')!.requestSubmit())
  expect(rename).toHaveBeenCalledExactlyOnceWith(CLUB.id, 'The club')
})

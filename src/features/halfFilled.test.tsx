// What's half filled in is there again after achat was closed. Each form that keeps it with `useKept`, or in another way, belongs here or beside its own tests.
import {act} from 'react'
import {createRoot, type Root} from 'react-dom/client'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import {AppProvider} from '@/app/context'
import {panelsFacet, screensFacet, settingsFacet} from '@/app/extensionPoints'
import {typeInto} from '@/app/typing.testing'
import {addressIn} from '@/chat/address'
import type {Person, RoomSummary} from '@/chat/api'
import {standIn, type SomeChat} from '@/chat/chat.testing'
import {createDevice} from '@/chat/drafts.testing'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {acceptInvitationsFeature} from './acceptInvitations'
import {ownProfileFeature} from './ownProfile'
import {peopleFeature} from './people'
import {spacesFeature} from './spaces'
import {startChatFeature} from './startChat'

const runtime = resolveFacetRuntimeSync([startChatFeature, spacesFeature, ownProfileFeature, acceptInvitationsFeature, peopleFeature])
const screen = (wanted: string) => {
  const {Component} = runtime.read(screensFacet).find(({id}) => id === wanted)!
  return <Component argument={null} />
}
const setting = (wanted: string) => {
  const {Component} = runtime.read(settingsFacet).find(({id}) => id === wanted)!
  return <Component />
}
const about = () => {
  const {Component} = runtime.read(panelsFacet).find(({id}) => id === 'about')!
  return <Component roomId="!r" argument={null} onClose={() => {}} />
}
const CHOSEN = 'Chosen:'
const BEA: Person = {id: '@bea:x', name: 'Bea', me: false, picture: null}
const ROOM = {id: '!r', name: 'Lake', direct: false, personId: null, encrypted: true, topic: '', picture: null, notify: 'mentions', invited: false} as unknown as RoomSummary
const given: SomeChat = {
  ready: () => true,
  rooms: () => [ROOM], room: () => ROOM, joining: {addressIn}, identities: {of: () => null}, replaced: {before: () => null},
  ownProfile: {current: () => ({id: '@me:x', name: 'Me', me: true, picture: null}), load: async () => {}, saving: () => ({now: false, error: ''})},
  invitations: {servers: () => []},
  people: {known: async () => [BEA], met: async () => [], inRoom: async () => [], banned: async () => [], watch: () => () => {}},
  roomSettings: {allowed: async () => ({change: true, invite: false, remove: () => false, ban: () => false, unban: () => false, roles: () => []})},
}

let page: HTMLElement
let root: Root
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  page = document.body.appendChild(document.createElement('div'))
})
afterEach(async () => {
  await act(async () => root.unmount())
  page.remove()
  vi.unstubAllGlobals()
})

it.each([
  ['the name of a new group', 'Name', () => screen('new-group'), null],
  ['the name of a new space', 'Name', () => screen('new-space'), null],
  ['one’s own name', 'Your name', () => setting('you'), null],
  ['the name of a server whose invitations to accept', 'Name of the server', () => setting('invitations'), null],
  ['what a room is about', 'Topic', about, 'Edit'],
])('%s is there again after achat was closed', async (_, label, form, opens) => {
  const device = createDevice()
  const start = async () => {
    root = createRoot(page)
    await act(async () => root.render(<AppProvider chat={standIn({...given, drafts: device.reopen()})} runtime={runtime}>{form()}</AppProvider>))
  }
  const field = () => [...page.querySelectorAll('label')].find(({textContent}) => textContent!.startsWith(label))!.querySelector<HTMLInputElement>('input, textarea')!
  await start()
  if (opens) await act(async () => [...page.querySelectorAll('button')].find(({textContent}) => textContent === opens)!.click())
  await act(async () => typeInto(field(), 'Thursdays at'))
  await act(async () => root.unmount())
  await start() // what was open is open again
  expect(field().value).toBe('Thursdays at')
})

it('whoever was picked for a new group is still in it after achat was closed', async () => {
  const device = createDevice()
  const start = async () => {
    root = createRoot(page)
    await act(async () => root.render(<AppProvider chat={standIn({...given, drafts: device.reopen()})} runtime={runtime}>{screen('new-group')}</AppProvider>))
  }
  const picked = () => [...page.querySelectorAll('.picked button')].map(button => button.getAttribute('aria-label'))
  await start()
  await act(async () => page.querySelector<HTMLElement>('.people button')!.click())
  expect(picked()).toEqual(['Bea is in it. Leave out'])
  await act(async () => root.unmount())
  await start()
  expect(picked()).toEqual(['Bea is in it. Leave out'])
})

describe('a picture for a room', () => {
  const press = (words: string) => act(async () => [...page.querySelectorAll('button')].find(({textContent}) => textContent === words)!.click())
  const isOpen = () => [...page.querySelectorAll('button')].some(({textContent}) => textContent === 'Cancel')
  const choose = (...files: File[]) => act(async () => {
    const field = page.querySelector<HTMLInputElement>('input[type=file]')!
    Object.defineProperty(field, 'files', {value: files, configurable: true})
    field.dispatchEvent(new Event('change', {bubbles: true}))
  })
  const start = async (device: ReturnType<typeof createDevice>) => {
    root = createRoot(page)
    await act(async () => root.render(<AppProvider chat={standIn({...given, drafts: device.reopen()})} runtime={runtime}>{about()}</AppProvider>))
  }

  it('is there again after achat was closed, in a form that’s open', async () => {
    const device = createDevice()
    await start(device)
    await press('Edit')
    await choose(new File(['x'], 'lake.png', {type: 'image/png'}))
    await act(async () => root.unmount())
    await start(device)
    await vi.waitFor(() => act(async () => expect(page.textContent).toContain(`${CHOSEN} lake.png`)))
    await choose()
    expect([page.textContent.includes(CHOSEN), isOpen()], 'taken out, and the form stays').toEqual([false, true])
  })

  it('is gone for good once that’s cancelled', async () => {
    const device = createDevice()
    await start(device)
    await press('Edit')
    await choose(new File(['x'], 'lake.png', {type: 'image/png'}))
    expect(page.textContent).toContain(`${CHOSEN} lake.png`)
    await press('Cancel')
    expect(isOpen()).toBe(false)
    await vi.waitFor(() => expect(device.isEmpty()).toBe(true))
    await press('Edit')
    expect(page.textContent).not.toContain(CHOSEN)
  })
})

import {act} from 'react'
import {createRoot, type Root} from 'react-dom/client'
import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {AppProvider} from '@/app/context'
import {startTapping} from '@/app/settled.testing'
import type {ChatApi, Person, RoomPerson} from '@/chat/api'
import {standIn} from '@/chat/chat.testing'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {Invite} from './people'

const person = (name: string): Person => ({id: `@${name}:x`, name, me: false, picture: null})
const invite = vi.fn<(roomId: string, id: string) => Promise<void>>()
const readHistory = vi.fn<() => Promise<boolean>>()
let page: HTMLElement
let root: Root
let arrive: (people: RoomPerson[]) => void
let changed: () => void
let there: Promise<RoomPerson[]>
let clock: ReturnType<typeof startTapping>
let chat: ChatApi
beforeEach(async () => {
  clock = startTapping()
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  invite.mockReset().mockResolvedValue()
  readHistory.mockReset().mockResolvedValue(false)
  const people = Promise.withResolvers<RoomPerson[]>()
  there = people.promise
  arrive = people.resolve
  chat = standIn({
    identities: {of: () => null}, joining: {addressIn: () => null}, roomSettings: {newcomersReadHistory: readHistory},
    people: {inRoom: () => there, watch: (_, hear) => { changed = hear; return () => {} }, find: async () => [], known: async () => [person('ann'), person('bea')], met: async () => [], invite},
  })
  page = document.body.appendChild(document.createElement('div'))
  root = createRoot(page)
  await act(async () => root.render(<AppProvider chat={chat} runtime={resolveFacetRuntimeSync([])}><Invite roomId="!r" /></AppProvider>))
})
afterEach(async () => {
  await act(async () => root.unmount())
  await clock.pass(5000) // or what waits for a second tap would still do so in the next test
  page.remove()
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})
const row = (name: string) => [...page.querySelectorAll('.person-row')].find(({textContent}) => textContent!.includes(`@${name}:x`))
const question = () => page.querySelector('dialog')
const button = (words: string) => [...page.querySelectorAll('dialog button')].find(({textContent}) => textContent === words)
const pick = async (name: string) => {
  await clock.tap(row(name))
  await clock.pass(1000)
}
const press = async (words: string) => {
  await clock.tap(button(words))
  await clock.pass(1000)
}

it('invites only after a Yes, and whoever was asked about', async () => {
  await pick('ann')
  expect(question()!.textContent).toContain('@ann:x')
  expect(button('Invite')!.hasAttribute('autofocus'), 'so that Enter invites').toBe(true)
  await press('Cancel')
  expect(question()).toBeNull()
  expect(invite).not.toHaveBeenCalled()
  await pick('bea')
  await press('Invite')
  expect(question()).toBeNull()
  expect(invite).toHaveBeenCalledExactlyOnceWith('!r', '@bea:x')
  expect(row('bea')).toBeUndefined()
  expect(page.querySelector('[role=status]')!.textContent).toBe('bea is invited.')
})

it('doesn’t take the second half of a double tap on somebody for the answer', async () => {
  await clock.tap(row('ann'))
  await clock.pass(150)
  await clock.tap(button('Invite'))
  expect(invite).not.toHaveBeenCalled()
  await clock.pass(1000)
  await press('Invite')
  expect(invite).toHaveBeenCalledOnce()
})

it.each(['Cancel', 'Invite'])('doesn’t ask about whoever lies under “%s” after a double tap on it', async words => {
  await pick('ann')
  await clock.tap(button(words))
  await clock.pass(150)
  await clock.tap(row('bea'))
  expect(question()).toBeNull()
})

it('asks at once, however long the server takes to say who reads the history', async () => {
  readHistory.mockReturnValue(new Promise(() => {}))
  await pick('ann')
  expect(question()!.textContent).toContain('can also read what was written here before')
  await press('Cancel')
  readHistory.mockResolvedValueOnce(false)
  await pick('ann')
  expect(question()!.textContent).not.toContain('can also read')
  await press('Cancel')
  await pick('ann')
  expect(question()!.textContent).toContain('can also read what was written here before')
})

it('doesn’t offer somebody again while they’re being invited, however late it’s known who is there', async () => {
  invite.mockReturnValueOnce(new Promise(() => {}))
  await pick('ann')
  await press('Invite')
  expect(row('ann')).toBeUndefined()
  await act(async () => arrive([]))
  expect(row('ann')).toBeUndefined()
})

it('says that newcomers can read the history, also when that isn’t known', async () => {
  const says = async () => {
    await pick('ann')
    const words = question()!.textContent
    await press('Cancel')
    return words.includes('can also read what was written here before')
  }
  expect(await says()).toBe(false)
  readHistory.mockResolvedValue(true)
  expect(await says()).toBe(true)
  readHistory.mockResolvedValue(false)
  await pick('ann')
  await press('Cancel')
  readHistory.mockRejectedValue(new Error('offline'))
  expect(await says()).toBe(true)
})

it('offers somebody again when inviting them failed, and says why', async () => {
  invite.mockRejectedValueOnce(new Error('Not allowed'))
  await pick('ann')
  await press('Invite')
  expect(page.querySelector('[role=alert]')!.textContent).toBe('Not allowed')
  expect(row('ann')).toBeDefined()
})

it('doesn’t offer somebody who has joined since', async () => {
  await act(async () => arrive([]))
  expect(row('ann')).toBeDefined()
  there = Promise.resolve([person('ann') as RoomPerson])
  await act(async () => changed())
  expect(row('ann')).toBeUndefined()
})

it('keeps what was typed until somebody is invited', async () => {
  const box = page.querySelector('input')!
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(box, 'ann')
    box.dispatchEvent(new Event('input', {bubbles: true}))
  })
  await pick('ann')
  await press('Cancel')
  expect(box.value).toBe('ann')
  invite.mockRejectedValueOnce(new Error('Their server doesn’t answer.'))
  await pick('ann')
  await press('Invite')
  expect(box.value).toBe('ann')
  await pick('ann')
  await press('Invite')
  expect(box.value).toBe('')
})

it('says nothing of a history when it’s about a space, where nobody writes', async () => {
  await act(async () => root.render(<AppProvider key="space" chat={chat} runtime={resolveFacetRuntimeSync([])}><Invite roomId="!r" isSpace /></AppProvider>))
  await pick('ann')
  expect(question()!.textContent).toContain('@ann:x')
  expect(question()!.textContent).not.toContain('written here')
  await press('Invite')
  expect(invite).toHaveBeenCalledExactlyOnceWith('!r', '@ann:x')
})

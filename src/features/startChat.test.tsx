import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {AppProvider} from '@/app/context'
import {screensFacet} from '@/app/extensionPoints'
import {addressIn} from '@/chat/address'
import type {ChatApi, Person} from '@/chat/api'
import {standIn, type SomeChat} from '@/chat/chat.testing'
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
  const chat = standIn({
    rooms: () => [], joining: {addressIn},
    people: {lookUp: () => new Promise<Person>(resolve => { answer = resolve })},
  })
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

const NOBODY = '@nmae:example.org'
const open = async (id: string, given: SomeChat, argument: string | null = null) => {
  const chat: ChatApi = standIn({rooms: () => [], ...given})
  const runtime = resolveFacetRuntimeSync([startChatFeature])
  const {Component} = runtime.read(screensFacet).find(screen => screen.id === id)!
  const page = document.createElement('div')
  const root = createRoot(page)
  await act(async () => root.render(<AppProvider chat={chat} runtime={runtime}><Component argument={argument} /></AppProvider>))
  return {page, root, box: () => page.querySelector('input'), button: () => page.querySelector<HTMLElement>('button.primary, .people button')}
}

it('says why a chat couldn’t be started, and keeps the address that was typed', async () => {
  const {page, root, box, button} = await open('new', {
    people: {known: async () => [], met: async () => [], lookUp: async () => { throw new Error('no answer') }},
    joining: {addressIn, direct: async () => { throw new Error('Their server doesn’t answer.') }},
  })
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(box(), NOBODY)
    box()!.dispatchEvent(new Event('input', {bubbles: true}))
    await vi.advanceTimersByTimeAsync(1000)
  })
  await act(async () => button()!.click())
  expect(page.querySelector('[role=alert]')!.textContent).toBe('Their server doesn’t answer.')
  expect(box()!.value).toBe(NOBODY)
  await act(async () => root.unmount())
})

it.each([NOBODY, `https://matrix.to/#/${NOBODY}`])('says that a link leads to nobody, and puts the address where it can be corrected: %s', async argument => {
  const {page, root, box, button} = await open('join', {joining: {addressIn}, people: {lookUp: async () => null}}, argument)
  expect(page.textContent).toContain('Nobody has the address @nmae:example.org. Check the spelling.')
  expect(box()!.value).toBe(NOBODY)
  expect(button()!.textContent).toBe('Look')
  await act(async () => root.unmount())
})

it('still lets you write to somebody if it can’t be known whether they exist', async () => {
  const {page, root, button} = await open('join', {joining: {addressIn}, people: {lookUp: async () => { throw new Error('Their server is quiet.') }}}, NOBODY)
  expect(page.textContent).toContain('Their server is quiet.')
  expect(button()!.textContent).toBe('Send a message')
  await act(async () => root.unmount())
})

it.each([
  ['doesn’t know any more', async () => null],
  ['says nothing about', async () => { throw new Error('no answer') }],
])('leads to the chat you have with somebody whom the server %s, without a doubt', async (_, lookUp) => {
  const {page, root, button} = await open('join', {joining: {addressIn}, people: {lookUp}, rooms: () => [{personId: NOBODY}]}, NOBODY)
  expect(page.textContent).not.toMatch(/Nobody|no answer/)
  expect(button()!.textContent).toBe('Send a message')
  await act(async () => root.unmount())
})

it('doesn’t say that a link leads to nobody before it’s known with whom you have a chat', async () => {
  const {page, root, button} = await open('join', {ready: () => false, joining: {addressIn}, people: {lookUp: async () => null}}, NOBODY)
  expect(page.textContent).not.toContain('Nobody')
  expect(button()!.textContent).toBe('Send a message')
  await act(async () => root.unmount())
})

it.each([
  ['the box, on a computer, if nothing else has it', false, false, true],
  ['nothing on a phone, whose keyboard would open', true, false, false],
  ['what somebody writes in meanwhile', false, true, false],
])('gives the focus of the button that’s gone to %s', async (_, isTouch, writesElsewhere, takesIt) => {
  vi.stubGlobal('matchMedia', () => ({matches: isTouch}))
  const elsewhere = document.body.appendChild(document.createElement('textarea'))
  let answer!: (person: null) => void
  const {page, root, box} = await open('join', {joining: {addressIn}, people: {lookUp: () => new Promise<null>(resolve => { answer = resolve })}}, NOBODY)
  document.body.append(page)
  page.querySelector<HTMLElement>('button.primary')!.focus()
  if (writesElsewhere) elsewhere.focus()
  await act(async () => answer(null))
  expect(document.activeElement === box()).toBe(takesIt)
  if (writesElsewhere) expect(document.activeElement).toBe(elsewhere)
  await act(async () => root.unmount())
  page.remove()
  elsewhere.remove()
})

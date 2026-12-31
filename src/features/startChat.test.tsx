import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {AppProvider} from '@/app/context'
import {screensFacet} from '@/app/extensionPoints'
import {roomHref} from '@/app/route'
import {typeInto} from '@/app/typing.testing'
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

/** Until achat has asked the server about it. */
const type = (box: HTMLInputElement | null, text: string) => act(async () => {
  typeInto(box!, text)
  await vi.advanceTimersByTimeAsync(1000)
})
const named = (page: HTMLElement, name: string | RegExp) => [...page.querySelectorAll('button')].find(button => (button.getAttribute('aria-label') ?? button.textContent).match(name))

it('says why a chat couldn’t be started, and keeps the address that was typed', async () => {
  const {page, root, box, button} = await open('new', {
    people: {known: async () => [], met: async () => [], lookUp: async () => { throw new Error('no answer') }},
    joining: {addressIn, direct: async () => { throw new Error('Their server doesn’t answer.') }},
  })
  await type(box(), NOBODY)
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

const KIM: Person = {id: '@name:example.org', name: 'Kim', me: false, picture: null}
/** What the server says of these two, and of anybody else that theirs is silent. */
const lookUp = async (id: string) => {
  if (id === KIM.id) return KIM
  if (id === NOBODY) return null
  throw new Error('Their server is quiet.')
}
const strangers = {known: async () => [], met: async () => [], lookUp}

it('leads to the chat with the person who was chosen', async () => {
  location.hash = '#/screen/new'
  const {page, root, box, button} = await open('new', {people: strangers, joining: {addressIn, direct: async id => `!with ${id}`}})
  await type(box(), KIM.id)
  expect(page.querySelector('.name')!.textContent).toBe('Kim')
  await act(async () => button()!.click())
  expect(location.hash).toBe(roomHref(`!with ${KIM.id}`))
  await act(async () => root.unmount())
})

it('looks for the address as it was corrected, after a link that led to nobody', async () => {
  const {page, root, box} = await open('join', {joining: {addressIn}, people: {lookUp}}, `https://matrix.to/#/${NOBODY}`)
  document.body.append(page) // or its form can't be sent
  expect(named(page, 'Send a message')).toBeUndefined()
  await type(box(), KIM.id)
  await act(async () => named(page, 'Look')!.click())
  expect([page.querySelector('h3')!.textContent, named(page, 'Send a message')]).toEqual(['Kim', expect.anything()])
  expect(page.textContent).not.toContain('Nobody')
  await act(async () => root.unmount())
  page.remove()
})

it('says of a new group’s people, too, that nobody has an address, or that it can’t be known, and why the group couldn’t be made', async () => {
  const QUIET = '@name:nowhere.example'
  const group = vi.fn<ChatApi['joining']['group']>(async () => { throw new Error('Their server doesn’t answer.') })
  const {page, root} = await open('new-group', {people: strangers, joining: {addressIn, group}})
  document.body.append(page) // or its form can't be sent
  const [name, box] = page.querySelectorAll('input')
  /** Where the person would be, right under the box. */
  const below = () => {
    const all = [...box.parentElement!.children]
    return all.slice(all.indexOf(box) + 1).map(({textContent}) => textContent).find(Boolean)
  }
  await type(name, 'Film night')
  await type(box, NOBODY)
  expect([below(), page.querySelectorAll('.person-row').length]).toEqual([`Nobody has the address ${NOBODY}. Check the spelling.`, 0])
  await type(box, QUIET)
  expect(below()).toBe('Their server is quiet.')
  await act(async () => page.querySelector<HTMLElement>('.person-row')!.click())
  expect(named(page, `${QUIET} is in it. Leave out`)).toBeDefined()
  await act(async () => named(page, /^Create group/)!.click())
  expect(group).toHaveBeenCalledExactlyOnceWith({name: 'Film night', people: [QUIET], encrypted: true})
  expect(page.querySelector('[role=alert]')!.textContent).toBe('Their server doesn’t answer.')
  expect(name.value, 'and all of it is still there').toBe('Film night')
  await act(async () => root.unmount())
  page.remove()
})

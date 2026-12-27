import {act} from 'react'
import {createRoot, type Root} from 'react-dom/client'
import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {AppProvider} from '@/app/context'
import {messageRenderersFacet} from '@/app/extensionPoints'
import type {ChatApi, Mention, Message, OutgoingText, RoomPerson} from '@/chat/api'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {toOutgoing} from '../../shared/markdown'
import {createDevice} from '@/chat/drafts.testing'
import {Attach} from './media/Attach'
import {stagingOf} from './media/staging'
import {TellsEveryone} from './tellsEveryone'
import {textFeature} from './text'

const ME = '@me:x'
const people = [{id: ME, me: true}, {id: '@ann:x'}, {id: '@bea:x'}, {id: '@new:x', invited: true}]
let page: HTMLElement
let root: Root
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  page = document.body.appendChild(document.createElement('div'))
  root = createRoot(page)
})
afterEach(async () => {
  await act(async () => root.unmount())
  vi.unstubAllGlobals()
  vi.useRealTimers()
  vi.restoreAllMocks()
})
const runtime = resolveFacetRuntimeSync(textFeature)
const chatWith = ({there = people as readonly object[], may = [ME] as readonly string[]} = {}) => ({
  subscribe: () => () => {}, version: () => 0, ready: () => true,
  people: {me: ME, inRoom: async () => there, watch: () => () => {}}, roomSettings: {mentionsEveryone: (text: OutgoingText) => toOutgoing(text).mentions_room, mayMentionEveryone: async (_: string, id = ME) => may.includes(id)},
}) as unknown as ChatApi

const line = async (text: string, {before, mentions, ...rest}: {before?: string; mentions?: Mention[]} & Parameters<typeof chatWith>[0] = {}) => {
  const chat = chatWith(rest)
  await act(async () => root.render(<AppProvider chat={chat} runtime={runtime}><TellsEveryone roomId="!r" text={text} before={before} mentions={mentions} /></AppProvider>))
  return page.querySelector('[role=status]')?.textContent ?? null
}

it('says how many others a text will notify, however the word got there', async () => {
  expect(await line('dinner? @room')).toBe('@room notifies all 2 others here.')
  expect(await line('dinner? @roomy `@room`')).toBeNull()
  expect(await line('@room', {mentions: [{userId: '@room:x', text: '@room'}]}), 'a person with that name').toBeNull()
})

it('says nothing where it notifies nobody, or no more than any message', async () => {
  expect(await line('@room', {may: []})).toBeNull()
  expect(await line('@room', {there: people.slice(0, 2)})).toBeNull()
})

it.each([
  ['fails', async () => { throw new Error('offline') }],
  ['never ends', () => new Promise<never>(() => {})],
])('says so without a number when counting people %s, and also when asking whether you may does', async (_, unknown) => {
  vi.useFakeTimers({toFake: ['setTimeout']})
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  const shown = async (chat: ChatApi) => {
    await act(async () => root.render(<AppProvider chat={chat} runtime={runtime}><TellsEveryone roomId="!r" text="@room" /></AppProvider>))
    await act(() => vi.advanceTimersByTimeAsync(3000))
    return page.textContent
  }
  const [uncounted, unsure] = [chatWith(), chatWith()]
  uncounted.people.inRoom = unknown
  unsure.roomSettings.mayMentionEveryone = unknown
  expect(await shown(uncounted)).toBe('@room notifies everyone here.')
  expect(await shown(unsure)).toBe('@room notifies all 2 others here.')
})

it('counts again when somebody comes or goes, and goes by the last count', async () => {
  const chat = chatWith()
  let change!: () => void
  chat.people.watch = (_, changed) => { change = changed; return () => {} }
  await act(async () => root.render(<AppProvider chat={chat} runtime={runtime}><TellsEveryone roomId="!r" text="@room" /></AppProvider>))
  expect(page.textContent).toContain('all 2 others')
  const late = Promise.withResolvers<RoomPerson[]>()
  chat.people.inRoom = () => late.promise
  change()
  chat.people.inRoom = async () => [...people, {id: '@dan:x'}] as unknown as RoomPerson[]
  await act(async () => change())
  expect(page.textContent).toContain('all 3 others')
  await act(async () => late.resolve(people as unknown as RoomPerson[]))
  expect(page.textContent).toContain('all 3 others')
})

it('says it about a caption too', async () => {
  const chat = {...chatWith(), attachments: {refusal: async () => null, location: {look: async () => 'none'}}, drafts: createDevice().reopen()} as unknown as ChatApi
  await act(async () => root.render(<AppProvider chat={chat} runtime={runtime}><Attach roomId="!r" /></AppProvider>))
  await act(async () => stagingOf(chat).add('!r', [new File(['x'], 'notes.txt')], {body: 'read this, @room'}))
  expect(page.querySelector('dialog [role=status]')?.textContent).toBe('@room notifies all 2 others here.')
  await act(async () => stagingOf(chat).setCaption('!r', 'read this'))
  expect(page.querySelector('dialog [role=status]')).toBeNull()
})

it('says nothing about an edit of a message that told everyone already', async () => {
  expect(await line('@room at 9', {before: '@room at 8'})).toBeNull()
  expect(await line('@room at 9', {before: 'at 8'})).not.toBeNull()
})

it('lets @room stand out only from someone who may tell everyone, also when it’s loud for another reason', async () => {
  const [{Component}] = runtime.read(messageRenderersFacet)
  const standsOut = async (senderId: string, highlighted = true) => {
    const message = {id: '1', roomId: '!r', senderId, kind: 'm.text', body: '', highlighted, content: {html: 'Me, <span data-mx-room-mention="true">@room</span>'}} as unknown as Message
    const chat = chatWith({may: ['@ann:x']})
    await act(async () => root.render(<AppProvider key={senderId + highlighted} chat={chat} runtime={runtime}><Component message={message} /></AppProvider>))
    expect(page.textContent).toContain('@room')
    return page.querySelector('.mention') !== null
  }
  expect([await standsOut('@ann:x'), await standsOut('@bea:x'), await standsOut('@ann:x', false)]).toEqual([true, false, false])
})

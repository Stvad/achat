import {act} from 'react'
import {createRoot, type Root} from 'react-dom/client'
import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {AppProvider} from '@/app/context'
import {messageRenderersFacet} from '@/app/extensionPoints'
import type {ChatApi, Mention, Message, OutgoingText} from '@/chat/api'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {toOutgoing} from '../../shared/markdown'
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
})
const runtime = resolveFacetRuntimeSync(textFeature)
const chatWith = ({there = people as readonly object[], may = [ME] as readonly string[]} = {}) => ({
  subscribe: () => () => {}, version: () => 0, ready: () => true,
  people: {me: ME, inRoom: async () => there}, roomSettings: {mentionsEveryone: (text: OutgoingText) => toOutgoing(text).mentions_room, mayMentionEveryone: async (_: string, id = ME) => may.includes(id)},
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

import {act} from 'react'
import {createRoot, type Root} from 'react-dom/client'
import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import type {Doubt} from '@/chat/api'
import {standIn} from '@/chat/chat.testing'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {AppProvider} from './context'
import {Conversation} from './Conversation'
import {roomStatusFacet} from './extensionPoints'

vi.mock('./Timeline', () => ({Timeline: () => null}))
vi.mock('./Composer', () => ({Composer: () => <textarea />}))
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

const BEA = {id: '@bea:x.org', name: 'Bea', me: false, picture: null}
/** What's under the messages, as `identities` has it. */
const show = async (doubts: Doubt[], mayWrite: boolean) => {
  const chat = standIn({subscribe: () => () => {}, version: () => 0, room: () => ({id: '!r', replaced: false}), identities: {mayWrite: () => mayWrite, doubts: () => doubts}})
  const status = roomStatusFacet.of({id: 'typing', Component: () => <p>Bea is typing</p>})
  await act(async () => root.render(<AppProvider chat={chat} runtime={resolveFacetRuntimeSync(status)}><Conversation roomId="!r" covered={false} /></AppProvider>))
  return {hasBox: !!page.querySelector('textarea'), says: page.textContent, hasLine: page.textContent.includes('is typing')}
}

it('has a question in the place of the text box while nobody knows whether someone is still the same', async () => {
  const {hasBox, says, hasLine} = await show([{person: BEA, trust: 'changed', unconfirmed: []}], false)
  expect([hasBox, hasLine]).toEqual([false, false])
  expect(says).toContain('Is this still Bea?')
})

it('warns of a device that somebody hasn’t confirmed, over the text box', async () => {
  const {hasBox, says} = await show([{person: BEA, trust: 'verified', unconfirmed: ['TV']}], true)
  expect(hasBox).toBe(true)
  expect(says).toContain('they haven’t confirmed')
})

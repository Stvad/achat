import {act} from 'react'
import {createRoot, type Root} from 'react-dom/client'
import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import type {ChatApi, Message} from '@/chat/api'
import {createDevice} from '@/chat/drafts.testing'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {AppProvider} from './context'
import {MessageMenu} from './MessageMenu'

let root: Root
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  root = createRoot(document.body.appendChild(document.createElement('div')))
})
afterEach(async () => {
  await act(async () => root.unmount())
  document.body.replaceChildren()
  vi.unstubAllGlobals()
})

const show = async (of: Partial<Message>) => {
  const message = {id: '1', eventId: '$1', roomId: '!r', senderName: 'Mika', mine: false, kind: 'm.text', body: 'see you at eight', caption: null, attachment: null, trustIssue: null, content: {}, ...of} as Message
  const chat = {subscribe: () => () => {}, version: () => 0, threads: {here: null}, drafts: createDevice().reopen()} as unknown as ChatApi
  await act(async () => root.render(<AppProvider chat={chat} runtime={resolveFacetRuntimeSync([])}><MessageMenu message={message} tops={[]} onClose={() => {}} /></AppProvider>))
  return document.querySelector('dialog .quote')!
}

it('says whose message it’s for, and what that says', async () => {
  expect((await show({})).textContent).toBe('Mikasee you at eight')
  const dialog = document.querySelector('dialog')!
  expect(document.getElementById(dialog.getAttribute('aria-describedby')!)?.textContent, 'to a screen reader too').toBe('Mikasee you at eight')
  expect((await show({mine: true})).textContent).toBe('Yousee you at eight')
})

it('has the warning that the message has', async () => {
  expect((await show({trustIssue: {text: 'Not encrypted', level: 'warning'}})).querySelector('.trust.warning')?.textContent).toBe('Not encrypted')
  expect((await show({trustIssue: {text: 'Unlocked later', level: 'sign'}})).querySelector('[role=img]')?.getAttribute('aria-label')).toBe('Unlocked later')
})

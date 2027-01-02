import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import type {Message} from '@/chat/api'
import {standIn} from '@/chat/chat.testing'
import {createDevice} from '@/chat/drafts.testing'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {AppProvider, composersOf, useAnswering} from './context'

beforeEach(() => void vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true))
afterEach(() => void vi.unstubAllGlobals())

const reply = (eventId: string) => {
  const message = {eventId, roomId: '!r', senderId: '@b:x'} as Message
  return {id: 'reply', label: 'Replying', message, replyTo: message}
}
/** What a control beside the text box has when it begins to send something, such as a voice message. */
const beginToSend = async (begin: (composers: ReturnType<typeof composersOf>) => void) => {
  const chat = standIn({drafts: createDevice().reopen()})
  const composers = composersOf(chat)
  begin(composers)
  let now: ReturnType<typeof useAnswering>
  const Control = () => {
    now = useAnswering('!r')
    return null
  }
  const root = createRoot(document.createElement('div'))
  await act(async () => root.render(<AppProvider chat={chat} runtime={resolveFacetRuntimeSync([])}><Control /></AppProvider>))
  return {composers, sending: now!, end: () => act(async () => root.unmount())}
}

it('ends the answer once something else was sent for it, and keeps what’s typed', async () => {
  const {composers, sending, end} = await beginToSend(composers => composers.start('!r', reply('$1')))
  expect(sending.replyTo?.eventId).toBe('$1')
  await act(async () => composers.setText('!r', 'half a thought'))
  sending.answered()
  expect(composers.read('!r')).toMatchObject({text: 'half a thought', mode: null})
  await end()
})

it('doesn’t wait for the message to answer once something was sent, unless it’s another one by then', async () => {
  const {composers, sending, end} = await beginToSend(composers => composers.answer('!r', '$1'))
  expect(sending.replyTo).toBeUndefined()
  await act(async () => composers.answer('!r', '$2'))
  await act(async () => sending.answered())
  expect(composers.read('!r').answers).toBe('$2')
  await act(async () => composers.answer('!r', '$1'))
  await act(async () => sending.answered())
  expect(composers.read('!r').answers).toBeNull()
  await end()
})

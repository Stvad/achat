// @vitest-environment happy-dom
import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {expect, it, vi} from 'vitest'
import {answering} from '@/app/ask.testing'
import {AppProvider, useSheets} from '@/app/context'
import {actionsFacet, overlaysFacet, type MessageAction} from '@/app/extensionPoints'
import type {Message} from '@/chat/api'
import {standIn} from '@/chat/chat.testing'
import {losesFormatting} from '@/chat/formatting'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {messageActionsFeature} from './messageActions'

it('says when the server wouldn’t delete a message, and in which chat if that’s another one', async () => {
  const listeners = new Set<(message: Message) => void>()
  const chat = standIn({room: () => ({name: 'Garden'}), changes: {onDeleteRefused: (listener: (message: Message) => void) => {
    listeners.add(listener)
    return () => void listeners.delete(listener)
  }}})
  const runtime = resolveFacetRuntimeSync([messageActionsFeature])
  const said: string[] = []
  const Hear = () => {
    useSheets().onFailed(error => said.push((error as Error).message))
    return null
  }
  const root = createRoot(document.createElement('div'))
  await act(async () => root.render(<AppProvider chat={chat} runtime={runtime}><Hear />{runtime.read(overlaysFacet).map(({id, Component}) => <Component key={id} />)}</AppProvider>))
  for (const at of ['#/room/!r', '#/room/!other', '#/']) {
    location.hash = at
    listeners.forEach(listener => listener({roomId: '!r'} as Message))
  }
  expect(said).toEqual([
    'The server wouldn’t delete the message, so everyone can still see it.',
    'The server wouldn’t delete a message in “Garden”, so everyone can still see it.',
    'The server wouldn’t delete a message in “Garden”, so everyone can still see it.',
  ])
  await act(async () => root.unmount())
  expect(listeners.size).toBe(0)
})

it.each([[true, 'Delete this message for everyone?'], [false, 'Delete the message from Bea for everyone?\n@bea:x']])('deletes only after asking (one’s own: %s)', async (mine, question) => {
  const deleted = vi.fn(async () => {})
  let may = true
  const chat = standIn({changes: {delete: deleted, canDelete: () => may}})
  const message = {mine, senderName: 'Bea', senderId: '@bea:x'} as Message
  const action = resolveFacetRuntimeSync([messageActionsFeature]).read(actionsFacet).find((each): each is MessageAction => each.id === 'delete')!
  const press = async (words: string, meanwhile = () => {}) => expect((await answering(words, () => {
    const running = action.run({message, chat} as Parameters<typeof action.run>[0])
    queueMicrotask(meanwhile)
    return running
  })).question).toBe(question)
  await press('Cancel')
  await expect(press('Delete for everyone', () => { may = false }), 'somebody took the right to it away meanwhile').rejects.toThrow('isn’t possible any more')
  expect(deleted).not.toHaveBeenCalled()
  may = true
  await press('Delete for everyone')
  expect(deleted).toHaveBeenCalledExactlyOnceWith(message)
})

it('asks before “Edit” would show words that are hidden as a spoiler, and begins only after a yes', async () => {
  const action = resolveFacetRuntimeSync([messageActionsFeature]).read(actionsFacet).find((each): each is MessageAction => each.id === 'edit')!
  const message = {mine: true, kind: 'm.text', body: 'the butler did it', caption: null, content: {html: '<span data-mx-spoiler>the butler did it</span>'}} as unknown as Message
  const chat = standIn({changes: {losesFormatting}})
  const compose = vi.fn()
  const press = async (words: string) => expect((await answering(words, () => action.run({message, chat, compose} as unknown as Parameters<typeof action.run>[0]))).question).toMatch(/spoiler/)
  await press('Cancel')
  expect(compose).not.toHaveBeenCalled()
  await press('Edit anyway')
  expect(compose).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({id: 'edit', message, text: 'the butler did it'}))
})

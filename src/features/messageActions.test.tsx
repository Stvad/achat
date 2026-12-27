// @vitest-environment happy-dom
import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {expect, it} from 'vitest'
import {AppProvider, useSheets} from '@/app/context'
import {overlaysFacet} from '@/app/extensionPoints'
import type {ChatApi, Message} from '@/chat/api'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {messageActionsFeature} from './messageActions'

it('says when the server wouldn’t delete a message, and in which chat if that’s another one', async () => {
  const listeners = new Set<(message: Message) => void>()
  const chat = {subscribe: () => () => {}, version: () => 0, room: () => ({name: 'Garden'}), changes: {onDeleteRefused: (listener: (message: Message) => void) => {
    listeners.add(listener)
    return () => void listeners.delete(listener)
  }}} as unknown as ChatApi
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

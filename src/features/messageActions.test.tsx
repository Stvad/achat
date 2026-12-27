// @vitest-environment happy-dom
import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {expect, it} from 'vitest'
import {AppProvider, useSheets} from '@/app/context'
import {overlaysFacet} from '@/app/extensionPoints'
import type {ChatApi} from '@/chat/api'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {messageActionsFeature} from './messageActions'

it('says when the server wouldn’t delete a message, for as long as achat shows', async () => {
  const listeners = new Set<() => void>()
  const chat = {subscribe: () => () => {}, version: () => 0, changes: {onDeleteRefused: (listener: () => void) => {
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
  listeners.forEach(listener => listener())
  expect(said).toEqual(['The server wouldn’t delete the message, so everyone can still see it.'])
  await act(async () => root.unmount())
  expect(listeners.size).toBe(0)
})

import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {expect, it, vi} from 'vitest'
import {AppProvider} from '@/app/context'
import type {ChatApi} from '@/chat/api'
import {createDevice} from '@/chat/drafts.testing'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {useNames} from './names'

it('keeps the names it knows when a later look fails', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const inRoom = vi.fn().mockResolvedValueOnce([{id: '@a', name: 'Ada', me: false}]).mockRejectedValue(new Error('offline'))
  const chat = {subscribe: () => () => {}, version: () => 0, threads: {here: null}, drafts: createDevice().reopen(), people: {inRoom}} as unknown as ChatApi
  const page = document.createElement('div')
  const root = createRoot(page)
  const Typing = ({wanted}: {wanted: boolean}) => useNames('!r', {wanted})(['@a'])
  for (const [wanted, shown] of [[false, '@a'], [true, 'Ada'], [false, 'Ada'], [true, 'Ada']] as const) {
    await act(async () => root.render(<AppProvider chat={chat} runtime={resolveFacetRuntimeSync([])}><Typing wanted={wanted} /></AppProvider>))
    expect(page.textContent).toBe(shown)
  }
  expect(inRoom).toHaveBeenCalledTimes(2)
  await act(async () => root.unmount())
  vi.unstubAllGlobals()
})

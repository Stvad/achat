import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {AppProvider} from '@/app/context'
import {settingsFacet} from '@/app/extensionPoints'
import type {Sharing} from '@/chat/api'
import {standIn} from '@/chat/chat.testing'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {readingFeature} from '.'

beforeEach(() => void vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true))
afterEach(() => {
  document.body.replaceChildren()
  vi.unstubAllGlobals()
})

it.each([['reading', 0], ['typing', 1]] as const)('turning %s off is what’s told, and turning it on again', async (what, place) => {
  const share = vi.fn(async (sharing: Partial<Sharing>) => !!sharing)
  const runtime = resolveFacetRuntimeSync(readingFeature)
  const {Component} = runtime.read(settingsFacet).find(({id}) => id === 'what-others-see')!
  const page = document.body.appendChild(document.createElement('div'))
  const chat = standIn({reading: {sharing: () => ({reading: true, typing: true}), share}})
  await act(async () => createRoot(page).render(<AppProvider chat={chat} runtime={runtime}><Component /></AppProvider>))
  const box = page.querySelectorAll('input')[place]!
  await act(async () => box.click())
  expect([box.checked, share.mock.calls]).toEqual([false, [[{[what]: false}]]])
  await act(async () => box.click())
  expect([box.checked, share.mock.lastCall]).toEqual([true, [{[what]: true}]])
})

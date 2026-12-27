import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {expect, it, vi} from 'vitest'
import type {ChatApi} from '@/chat/api'
import {AppProvider} from '@/app/context'
import {shellShortcuts} from '@/app/shortcuts/shell'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {features} from '..'
import {ShortcutList} from './ShortcutList'

it('lists every shortcut once, the way around first', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const page = document.body.appendChild(document.createElement('div'))
  const root = createRoot(page)
  await act(async () => root.render(
    <AppProvider chat={{subscribe: () => () => {}, version: () => 0} as unknown as ChatApi} runtime={resolveFacetRuntimeSync([...features, shellShortcuts])}><ShortcutList /></AppProvider>,
  ))
  const groups = [...page.querySelectorAll('section')].map(section => [section.querySelector('h3')!.textContent, [...section.querySelectorAll('dt')].map(({textContent}) => textContent)] as const)
  expect(groups.map(([title]) => title)).toEqual(['Getting around', 'On a message', 'Writing', 'Reading'])
  expect(groups[0][1].slice(0, 2)).toEqual(['Go to a conversation, person or message', 'This list'])
  expect(groups[1][1]).toContain('Edit')
  expect(groups[1][1]).not.toContain('Edit caption')
  const all = groups.flatMap(([, labels]) => labels)
  expect(new Set(all).size).toBe(all.length)
  await act(async () => root.unmount())
  vi.unstubAllGlobals()
})

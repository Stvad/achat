import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {expect, it, vi} from 'vitest'
import type {ChatApi} from '@/chat/api'
import {createDevice} from '@/chat/drafts.testing'
import {AppProvider} from '@/app/context'
import {createGuard} from '@/app/extensions/guard'
import {createLayers} from '@/app/extensions/layers'
import {bring} from '@/app/extensions/offer'
import type {Extensions} from '@/app/extensions/running'
import {keyOf} from '@/app/extensionPoints'
import {roomHref} from '@/app/route'
import {useShortcuts} from '@/app/shortcuts'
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

it('shows what a room’s extension put on keys, under its own heading, also if it asks not to', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  location.hash = roomHref('!a:x')
  const runtime = resolveFacetRuntimeSync([...features, shellShortcuts])
  const layers = createLayers(runtime)
  const guard = createGuard({onlyIn: '!a:x', watched: act => act(), tell: () => {}, onSlow: () => {}, onBroken: () => {}})
  layers.set('theirs', {kind: 'room', rooms: ['!a:x']}, bring(({actionsFacet: actions}) => ['Taken', ''].map((label, i) =>
    actions.of({about: 'openRoom', id: `x/${i}`, label, notIn: ['shortcuts'], group: 'Writing', keys: ['Mod+F', 'Mod+O'][i], run: () => {}})), 'room', guard, () => {}))
  const page = document.body.appendChild(document.createElement('div'))
  const root = createRoot(page)
  await act(async () => root.render(
    <AppProvider chat={{subscribe: () => () => {}, version: () => 0, room: () => null, drafts: createDevice().reopen()} as unknown as ChatApi} runtime={runtime} extensions={{layers} as unknown as Extensions}><ShortcutList /></AppProvider>,
  ))
  const inSection = (name: string) => [...page.querySelectorAll(`[aria-label="${name}"] dl > div`)].map(({textContent}) => textContent)
  expect(inSection('From extensions of this conversation')).toEqual(['TakenCtrl+F', 'Ctrl+O'])
  expect(inSection('Writing').join()).not.toContain('Taken')
  await act(async () => root.unmount())
  location.hash = ''
  vi.unstubAllGlobals()
})

it('all of achat’s actions keep their keys where a room’s extension changes only something else about them', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  location.hash = roomHref('!a:x')
  const runtime = resolveFacetRuntimeSync([...features, shellShortcuts])
  const layers = createLayers(runtime)
  let keys: Record<string, string> = {}
  const Keys = () => {
    const all = useShortcuts()
    keys = Object.fromEntries([...Map.groupBy(all, ({action}) => keyOf(action))].map(([key, each]) => [key, each.flatMap(({combinations}) => combinations.map(one => JSON.stringify(one))).sort().join()]))
    return null
  }
  const root = createRoot(document.createElement('div'))
  await act(async () => root.render(
    <AppProvider chat={{subscribe: () => () => {}, version: () => 0} as unknown as ChatApi} runtime={runtime} extensions={{layers} as unknown as Extensions}><Keys /></AppProvider>,
  ))
  const before = keys
  const guard = createGuard({onlyIn: '!a:x', watched: act => act(), tell: () => {}, onSlow: () => {}, onBroken: () => {}})
  await act(async () => layers.set('theirs', {kind: 'room', rooms: ['!a:x']}, bring(({change, actionsFacet: actions}) => change(actions, '*', each => ({...each})), 'room', guard, () => {})))
  expect(keys).toEqual(before)
  expect(Object.values(keys).join()).toContain('Escape')
  await act(async () => root.unmount())
  location.hash = ''
  vi.unstubAllGlobals()
})

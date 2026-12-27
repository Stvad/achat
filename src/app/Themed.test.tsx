import {act} from 'react'
import {createRoot, type Root} from 'react-dom/client'
import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import type {ChatApi} from '@/chat/api'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {AppProvider} from './context'
import {themesFacet} from './extensionPoints'
import {createExtensions} from './extensions/running'
import {createLayers} from './extensions/layers'
import {Themed} from './Themed'

let root: Root
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  localStorage.clear()
  root = createRoot(document.createElement('div'))
})
afterEach(async () => {
  await act(async () => root.unmount())
  vi.unstubAllGlobals()
})

it('gives all of achat the colours of the person’s own extension, and takes them back once it’s off', async () => {
  const runtime = resolveFacetRuntimeSync([])
  const layers = createLayers(runtime)
  const extensions = {...createExtensions({runtime, userId: '@me:x', safe: false, load: async () => ({default: () => []})}), layers}
  const chat = {subscribe: () => () => {}, version: () => 0} as unknown as ChatApi
  await act(async () => root.render(<AppProvider chat={chat} runtime={runtime} extensions={extensions}><Themed /></AppProvider>))
  const {style, dataset} = document.documentElement
  const now = () => [style.getPropertyValue('--bg'), style.getPropertyValue('--accent'), 'themed' in dataset]
  const theme = (colours: object) => ({contributions: [themesFacet.of({id: 'warm', colours})], changes: []})
  expect(now()).toEqual(['', '', false])

  await act(async () => layers.set('here', {kind: 'room', rooms: ['!a:x']}, theme({bg: '#fff'})))
  expect(now(), 'one of a room counts only there').toEqual(['', '', false])
  await act(async () => layers.set('warm', {kind: 'person', rooms: null}, theme({bg: {light: '#fee', dark: '#200'}})))
  expect(now()).toEqual(['light-dark(#fee, #200)', '', true])
  await act(async () => layers.set('warm', {kind: 'person', rooms: null}, theme({accent: {light: '#410', dark: '#fc9'}})))
  expect(now(), 'without what it gave before').toEqual(['', 'light-dark(#410, #fc9)', true])
  await act(async () => layers.drop('warm'))
  expect(now()).toEqual(['', '', false])
  extensions.dispose()
})

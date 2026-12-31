import {act} from 'react'
import {createRoot, type Root} from 'react-dom/client'
import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {standIn} from '@/chat/chat.testing'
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
  const chat = standIn()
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

it('goes from one version of the person’s own to the next, and back, with no other colours in between', async () => {
  const kept = new Map<string, string>()
  vi.stubGlobal('caches', {open: async () => ({put: async (key: string, value: Response) => void kept.set(key, await value.text()), match: async (key: string) => (kept.has(key) ? new Response(kept.get(key)) : undefined), delete: async (key: string) => kept.delete(key)})})
  const runtime = resolveFacetRuntimeSync([])
  const load = async (address: string) => ({default: () => themesFacet.of({id: 'warm', colours: {bg: {light: kept.get(address)!.trim(), dark: '#200'}}})})
  const extensions = createExtensions({runtime, userId: '@me:x', safe: false, load})
  await act(async () => root.render(<AppProvider chat={standIn()} runtime={runtime} extensions={extensions}><Themed /></AppProvider>))
  const now = () => /#\w+/.exec(document.documentElement.style.getPropertyValue('--bg'))?.[0]
  const seen: (string | undefined)[] = []
  const watching = new MutationObserver(() => { if (now() !== seen.at(-1)) seen.push(now()) })
  watching.observe(document.documentElement, {attributes: true})
  const until = (colour: string) => vi.waitFor(async () => {
    await act(async () => {})
    expect(now()).toBe(colour)
  })
  const {own} = extensions
  await act(() => own.put({name: 'Warm', source: '#fee', rooms: null}, 'one'))
  await until('#fee')
  await act(() => own.put({name: 'Warm', source: '#eef', rooms: null}, 'one'))
  await until('#eef')
  await act(() => own.goBack('one'))
  await until('#fee')
  watching.disconnect()
  extensions.dispose()
  expect(seen).toEqual(['#fee', '#eef', '#fee'])
})

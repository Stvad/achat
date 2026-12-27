import {expect, it, vi} from 'vitest'
import type {ChatApi} from '@/chat/api'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {followBackground} from './background'
import {backgroundFacet, type BackgroundWork} from './extensionPoints'
import {createGuard} from './extensions/guard'
import {createLayers} from './extensions/layers'
import {bring} from './extensions/offer'

const told: string[] = []
const work = (id: string): BackgroundWork => ({id, start: () => (told.push(`${id} starts`), () => void told.push(`${id} ends`))})
const pointsOf = ({read, broughtBy, subscribe}: ReturnType<typeof createLayers>) => ({read, broughtBy, subscribe, waiting: () => []})
const begin = (...all: BackgroundWork[]) => {
  told.length = 0
  const layers = createLayers(resolveFacetRuntimeSync(all.map(each => backgroundFacet.of(each))))
  return {layers, end: followBackground(pointsOf(layers), {} as ChatApi)}
}

it('starts and ends all of it, although some of it fails', () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  const fail = () => { throw new Error('broken') }
  const {end} = begin(work('first'), {id: 'no start', start: fail}, {id: 'no end', start: () => fail}, work('last'))
  expect(told.splice(0)).toEqual(['first starts', 'last starts'])
  end()
  expect(told).toEqual(['first ends', 'last ends'])
})

it('starts what an extension brings and ends it when that goes, and leaves the rest alone', () => {
  const {layers, end} = begin(work('own'), work('replaced'))
  told.length = 0
  layers.set('one', {kind: 'person', rooms: null}, {contributions: [work('extra'), work('replaced')].map(each => backgroundFacet.of(each)), changes: []})
  expect(told.splice(0)).toEqual(['replaced ends', 'replaced starts', 'extra starts'])
  layers.drop('one')
  expect(told.splice(0).toSorted()).toEqual(['extra ends', 'replaced ends', 'replaced starts'])
  end()
  layers.set('one', {kind: 'person', rooms: null}, {contributions: [backgroundFacet.of(work('late'))], changes: []})
  expect(told).toEqual(['own ends', 'replaced ends'])
})

it('lets achat’s own read what’s contributed for a room, and gives an extension’s only the chat', () => {
  const [own, theirs] = [vi.fn(() => () => {}), vi.fn(() => () => {})]
  const {layers, end} = begin({id: 'own', start: own})
  const guard = createGuard({onlyIn: null, watched: act => act(), tell: () => {}, onSlow: () => {}, onBroken: () => {}})
  layers.set('one', {kind: 'person', rooms: null}, bring(({backgroundFacet: background}) => background.of({id: 'theirs', start: theirs}), 'person', guard, () => {}))
  expect(own).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({read: layers.read}))
  expect(theirs.mock.calls.map(given => (given as unknown[]).length)).toEqual([1])
  end()
})

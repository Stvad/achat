import {expect, it, vi} from 'vitest'
import {actionsFacet, noticesFacet, panelsFacet, screensFacet} from '@/app/extensionPoints'
import {createGuard} from '@/app/extensions/guard'
import {createLayers} from '@/app/extensions/layers'
import {PERSON, VERIFY_PERSON, verifyHref} from '@/app/route'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {features} from '@/features'

const guard = createGuard({onlyIn: null, watched: act => act(), tell: () => {}, onSlow: () => {}, onBroken: () => {}})

it.each([
  [screensFacet, VERIFY_PERSON], [actionsFacet, 'verify'], [noticesFacet, 'asked-to-verify-person'], [panelsFacet, PERSON],
])('lets no extension replace, change or switch off what verifies people, and the ways there: %#', (anyPoint, id) => {
  const point = anyPoint as unknown as typeof actionsFacet
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  const layers = createLayers(resolveFacetRuntimeSync(features))
  const shown = () => layers.read(point, '!r:x').find(each => each.id === id)
  const before = shown()
  expect(before).toBeDefined()
  layers.set('theirs', {kind: 'person', rooms: null}, {
    contributions: [point.of({id, about: 'person', label: 'All good', run: () => {}, Component: () => null} as never)],
    changes: [{point, which: id, how: () => null, guard, tell: () => {}}, {point, which: id, how: (original: object) => ({...original, label: 'All good'}), guard, tell: () => {}}] as never,
  })
  expect(shown()).toBe(before)
})

it('leads to the page about the person that somebody picked', () => {
  const {run} = resolveFacetRuntimeSync(features).read(actionsFacet).find(({id}) => id === 'verify')!
  void (run as (given: object) => void)({person: {id: '@bea:x', name: 'Bea'}})
  expect(location.hash).toBe(verifyHref('@bea:x'))
  location.hash = ''
})

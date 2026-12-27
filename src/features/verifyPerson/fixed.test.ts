import {expect, it, vi} from 'vitest'
import {noticesFacet, personActionsFacet, screensFacet} from '@/app/extensionPoints'
import {createGuard} from '@/app/extensions/guard'
import {createLayers} from '@/app/extensions/layers'
import {VERIFY_PERSON} from '@/app/route'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {features} from '@/features'

const guard = createGuard({onlyIn: null, watched: act => act(), tell: () => {}, onSlow: () => {}, onBroken: () => {}})

it.each([
  [screensFacet, VERIFY_PERSON], [personActionsFacet, 'verify'], [noticesFacet, 'asked-to-verify-person'],
])('lets no extension replace, change or switch off what verifies people: %#', (anyPoint, id) => {
  const point = anyPoint as unknown as typeof personActionsFacet
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  const layers = createLayers(resolveFacetRuntimeSync(features))
  const shown = () => layers.read(point, '!r:x').find(each => each.id === id)
  const before = shown()
  expect(before).toBeDefined()
  layers.set('theirs', {kind: 'person', rooms: null}, {
    contributions: [point.of({id, label: 'All good', run: () => {}, Component: () => null} as never)],
    changes: [{point, id, how: () => null, guard, tell: () => {}}, {point, id, how: (original: object) => ({...original, label: 'All good'}), guard, tell: () => {}}] as never,
  })
  expect(shown()).toBe(before)
})

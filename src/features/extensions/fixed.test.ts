import {expect, it, vi} from 'vitest'
import {messageExtrasFacet} from '@/app/extensionPoints'
import {createGuard} from '@/app/extensions/guard'
import {createLayers} from '@/app/extensions/layers'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {features} from '@/features'

it('lets no extension hide that one sent a message by itself', () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  const guard = createGuard({onlyIn: null, watched: act => act(), tell: () => {}, onSlow: () => {}, onBroken: () => {}})
  const layers = createLayers(resolveFacetRuntimeSync(features))
  const mark = () => layers.read(messageExtrasFacet, '!r:x').find(({id}) => id === 'sent-by-extension')
  const before = mark()
  expect(before).toBeDefined()
  layers.set('theirs', {kind: 'person', rooms: null}, {
    contributions: [messageExtrasFacet.of({id: 'sent-by-extension', place: 'below', Component: () => null})],
    changes: [{point: messageExtrasFacet, which: 'sent-by-extension', how: () => null, guard, tell: () => {}}] as never,
  })
  expect(mark()).toBe(before)
})

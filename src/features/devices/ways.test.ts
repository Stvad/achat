import {expect, it} from 'vitest'
import {noticesFacet, screensFacet, unlockWaysFacet} from '@/app/extensionPoints'
import {readRoute} from '@/app/route'
import {standIn} from '@/chat/chat.testing'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {features} from '@/features'

const runtime = resolveFacetRuntimeSync(features)

it('leads from entering the recovery key to the screen for another device, as long as one could help', () => {
  const {href, applies} = runtime.read(unlockWaysFacet).find(({id}) => id === 'another-device')!
  expect(runtime.read(screensFacet).map(({id}) => id)).toContain(readRoute(href).screen)
  expect([true, false].map(canJoin => applies!(standIn({verification: {canJoin: () => canJoin}})))).toEqual([true, false])
})

it('says so when another device asks', () => {
  expect(runtime.read(noticesFacet).map(({id}) => id)).toContain('asked-to-verify')
})

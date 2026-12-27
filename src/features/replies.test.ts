import {expect, it, vi} from 'vitest'
import {actionsFacet} from '@/app/extensionPoints'
import type {Message} from '@/chat/api'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {repliesFeature} from './replies'

it('says over the text box what the quote will say', () => {
  const [reply] = resolveFacetRuntimeSync(repliesFeature).read(actionsFacet)
  const quoteOf = (message: object) => {
    const compose = vi.fn<(mode: {quote?: string}) => void>()
    reply.run({message: message as Message, compose} as never)
    return compose.mock.lastCall?.[0].quote
  }
  expect(quoteOf({kind: 'm.image', body: 'IMG_2041.png', caption: null, content: {}})).toBe('Photo')
  expect(quoteOf({kind: 'm.text', body: 'who: the butler!', caption: null, content: {html: 'who: <span data-mx-spoiler>the butler</span>!'}})).toBe('who: …!')
})

import {expect, it, vi} from 'vitest'
import {actionsFacet} from '@/app/extensionPoints'
import type {ChatApi, Message} from '@/chat/api'
import {inWords} from '@/chat/kinds'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {repliesFeature} from './replies'

it('says over the text box what the quote will say', () => {
  const [reply] = resolveFacetRuntimeSync(repliesFeature).read(actionsFacet)
  const compose = vi.fn()
  const message = {kind: 'm.image', body: 'IMG_2041.png', caption: 'who: the butler!', content: {html: 'who: <span data-mx-spoiler>the butler</span>!'}} as unknown as Message
  reply.run({message, compose, chat: {replies: {inWords}} as unknown as ChatApi} as never)
  expect(compose).toHaveBeenCalledWith(expect.objectContaining({quote: 'Photo: who: …!'}))
})

it('says so when it can’t show what’s answered', () => {
  expect(inWords({kind: 'unsupported', body: 'poll', caption: null, attachment: null, content: {}} as unknown as Message)).toBe('Something achat can’t show yet')
})

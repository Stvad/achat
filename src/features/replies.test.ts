import {expect, it, vi} from 'vitest'
import {actionsFacet, type MessageAction} from '@/app/extensionPoints'
import type {Message} from '@/chat/api'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {repliesFeature} from './replies'

it('doesn’t show over the text box what the sender of a message hid', () => {
  const reply = resolveFacetRuntimeSync(repliesFeature).read(actionsFacet).find(({id}) => id === 'reply') as MessageAction
  const compose = vi.fn()
  const message = {senderName: 'Mika', kind: 'm.text', body: 'it was the butler', caption: null, attachment: null, content: {html: 'it was <span data-mx-spoiler>the butler</span>'}} as unknown as Message
  void reply.run({message, compose} as unknown as Parameters<typeof reply.run>[0])
  expect(compose).toHaveBeenCalledWith(expect.objectContaining({quote: 'it was …'}))
})

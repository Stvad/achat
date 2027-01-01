import {expect, it, vi} from 'vitest'
import {actionsFacet, type MessageAction} from '@/app/extensionPoints'
import type {Message} from '@/chat/api'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {repliesFeature} from './replies'

it.each<[string, Partial<Message>, string]>([
  ['what the sender of a message hid', {kind: 'm.text', body: 'it was the butler', content: {html: 'it was <span data-mx-spoiler>the butler</span>'}}, 'it was …'],
  ['the name of a photo’s file', {kind: 'm.image', body: 'IMG_2041.png', attachment: {filename: 'IMG_2041.png'} as Message['attachment']}, 'Photo'],
  ['the name of a photo that its sender hid', {kind: 'm.image', body: 'the butler.png', attachment: {filename: 'the butler.png', spoiler: ''} as Message['attachment']}, 'Photo'],
])('doesn’t show %s over the text box when that’s answered', (_, of, quote) => {
  const reply = resolveFacetRuntimeSync(repliesFeature).read(actionsFacet).find(({id}) => id === 'reply') as MessageAction
  const compose = vi.fn()
  const message = {senderName: 'Mika', caption: null, attachment: null, content: {}, ...of} as unknown as Message
  void reply.run({message, compose} as unknown as Parameters<typeof reply.run>[0])
  expect(compose).toHaveBeenCalledWith(expect.objectContaining({quote}))
})

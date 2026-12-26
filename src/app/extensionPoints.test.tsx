import {describe, expect, it} from 'vitest'
import type {Message} from '@/chat/api'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {features} from '@/features'
import {messageRenderersFacet, pickRenderer} from './extensionPoints'

const message = (over: Partial<Message>): Message => ({
  id: '1', eventId: '$1', roomId: '!a:x', senderId: '@b:x', senderName: 'b', mine: false, sentAt: 0, kind: 'm.text', body: '', edited: false,
  reactions: [], status: 'sent', trustIssue: null, content: {}, ...over,
})
const rendererFor = (m: Message, extra: Parameters<typeof resolveFacetRuntimeSync>[0] = []) =>
  pickRenderer(resolveFacetRuntimeSync([features, extra]).read(messageRenderersFacet), m)?.id

describe('message renderers', () => {
  it('picks by kind and falls back to text for kinds nobody knows', () => {
    expect(rendererFor(message({kind: 'm.audio'}))).toBe('audio')
    expect(rendererFor(message({kind: 'undecryptable'}))).toBe('undecryptable')
    expect(rendererFor(message({kind: 'com.example.poll'}))).toBe('text')
  })

  it('lets an extension take over one room only', () => {
    const custom = messageRenderersFacet.of({
      id: 'big-text', matches: m => m.roomId === '!special:x' && m.kind === 'm.text', Component: () => null,
    })
    expect(rendererFor(message({roomId: '!special:x'}), custom)).toBe('big-text')
    expect(rendererFor(message({roomId: '!special:x', kind: 'm.audio'}), custom)).toBe('audio')
    expect(rendererFor(message({}), custom)).toBe('text')
  })
})

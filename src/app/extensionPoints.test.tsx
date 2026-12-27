import {describe, expect, it, vi} from 'vitest'
import type {ChatApi, Message} from '@/chat/api'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {features} from '@/features'
import {messageActionsFacet, messageRenderersFacet, panelsFacet, pickActions, pickRenderer} from './extensionPoints'
import {createGuard} from './extensions/guard'
import {createLayers} from './extensions/layers'
import {POINTS} from './extensions/offer'

const message = (over: Partial<Message>): Message => ({
  id: '1', eventId: '$1', transactionId: null, roomId: '!a:x', senderId: '@b:x', senderName: 'b', mine: false, sentAt: 0, kind: 'm.text', body: '', edited: false,
  caption: null, reactions: [], replyTo: null, threadId: null, thread: null, seenBy: [], status: 'sent', isChanging: false, notSentBecause: null, highlighted: false, trustIssue: null, attachment: null, content: {}, ...over,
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

it('leaves to achat what can’t be read or was deleted, whatever an extension draws', () => {
  const all = messageRenderersFacet.of({id: 'all', matches: () => true, Component: () => null})
  expect(['undecryptable', 'deleted', 'm.text'].map(kind => rendererFor(message({kind}), all))).toEqual(['undecryptable', 'deleted', 'all'])
})

it('leaves out a contribution that can’t judge a message, instead of failing', () => {
  const broken = () => { throw new Error('unexpected content') }
  const runtime = resolveFacetRuntimeSync([features,
    messageRenderersFacet.of({id: 'broken', matches: broken, Component: () => null}),
    messageActionsFacet.of({id: 'broken', label: 'Broken', applies: broken, run: () => {}}),
    messageActionsFacet.of({id: 'fine', label: 'Fine', run: () => {}}),
  ])
  const theirs = message({kind: 'm.image'})
  expect(pickRenderer(runtime.read(messageRenderersFacet), theirs)?.id).toBe('image')
  const no = () => false
  const chat = {changes: {canEdit: no, canDelete: no}, outbox: {canRetry: no, canDrop: no}, replies: {canReply: no}, threads: {here: null}} as unknown as ChatApi
  expect(pickActions(runtime.read(messageActionsFacet), theirs, chat).map(({id}) => id)).toEqual(['fine'])
})

const guard = createGuard({onlyIn: null, watched: act => act(), tell: () => {}, onSlow: () => {}, onBroken: () => {}})

it('has a point that says who may use it for everything features contribute, with the parts it says', () => {
  const runtime = resolveFacetRuntimeSync(features)
  const points = new Map(Object.values(POINTS).map(point => [point.id, point]))
  expect(runtime.facetIds().filter(id => !points.has(id))).toEqual([])
  for (const id of runtime.facetIds()) {
    for (const {value} of runtime.contributionsById(id)) {
      const item = {...value as {id: string}, fixed: undefined}
      const checked = points.get(id)!.check(item, guard, value)
      expect(Object.keys({...checked, fixed: undefined}).sort(), `${id}/${item.id}`).toEqual(Object.keys(item).sort())
    }
  }
})

it('takes a change to anything that features contribute, unless it’s fixed', () => {
  const layers = createLayers(resolveFacetRuntimeSync(features))
  const all = Object.values(POINTS).flatMap(point => layers.read(point).map(({id, fixed}: {id: string; fixed?: true}) => ({point, id, fixed})))
  const problems: string[] = []
  layers.set('one', {kind: 'person', rooms: null}, {contributions: [], changes: all.map(({point, id}) => ({point, id, how: original => ({...original}), guard, tell: problem => problems.push(problem)}))})
  Object.values(POINTS).forEach(point => layers.read(point))
  expect(problems.toSorted()).toEqual(all.flatMap(({id, fixed}) => (fixed ? [`“${id}” can’t be changed.`] : [])).toSorted())
})

it('doesn’t let an extension take away the page where it’s switched off', () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  const layers = createLayers(resolveFacetRuntimeSync(features))
  layers.set('one', {kind: 'person', rooms: null}, {
    contributions: [panelsFacet.of({id: 'extensions', title: 'Nothing here', Component: () => null})],
    changes: [{point: panelsFacet, id: 'extensions', how: () => null, guard, tell: () => {}}],
  })
  expect(layers.read(panelsFacet, '!a:x').find(({id}) => id === 'extensions')?.title).toBe('Extensions')
  warn.mockRestore()
})

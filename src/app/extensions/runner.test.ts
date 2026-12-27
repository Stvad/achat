import {beforeEach, expect, it, vi} from 'vitest'
import type {ChatApi, Message} from '@/chat/api'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {actionsFacet, type Action, type ActionOn} from '../extensionPoints'
import type {Reach} from './layers'
import type {Extension} from './offer'
import {createRunner} from './runner'

const [HERE, OTHER] = ['!a:x', '!b:x']
const chat = {
  subscribe: () => () => {}, version: () => 0, rooms: () => [HERE, OTHER].map(id => ({id})), room: (id: string) => ({id}), messages: () => [], sendText: async () => {}, spaces: {list: () => []}, reactions: {}, people: {},
} as unknown as ChatApi
const saw = vi.fn()
const looks: Extension = ({actionsFacet: actions}) => [
  actions.of({about: 'message', id: 'look', label: 'Look', applies: ({chat: its}) => { saw(its.rooms().map(({id}) => id), its.room(OTHER)?.id ?? null, 'spaces' in its); return true }, run: () => {}}),
]
beforeEach(() => {
  localStorage.clear()
  saw.mockClear()
})
const ask = async (extension: Extension, reach: Reach, at: object) => {
  const runner = createRunner(resolveFacetRuntimeSync([]), async () => ({default: extension}))
  runner.run('own', new Map([['one', {address: 'x', reach}]]))
  await vi.waitFor(() => expect(runner.state('one').kind).toBe('on'))
  const [action] = runner.layers.read(actionsFacet, HERE) as readonly Action[]
  ;(action as ActionOn<'message'>).applies!(at as {message: Message; chat: ChatApi})
  runner.dispose()
  return saw.mock.lastCall as unknown
}

it('gives one of a person’s own only the conversations that it’s for', async () => {
  const at = {message: {roomId: HERE}, chat}
  expect(await ask(looks, {kind: 'person', rooms: null}, at)).toEqual([[HERE, OTHER], OTHER, true])
  expect(await ask(looks, {kind: 'person', rooms: [HERE]}, at)).toEqual([[HERE], null, true])
  expect(await ask(looks, {kind: 'room', rooms: [HERE]}, at), 'a room’s has less').toEqual([[HERE], null, false])
})

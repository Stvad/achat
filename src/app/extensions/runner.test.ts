import {isValidElement, type ReactElement} from 'react'
import {beforeEach, describe, expect, it, vi} from 'vitest'
import type {ChatApi, Message} from '@/chat/api'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {actionsFacet, composerModesFacet, composerSuggestersFacet, messageExtrasFacet, textLinksFacet, type Action, type ActionOn, type MessageAction, type OpenRoomAction, type Place} from '../extensionPoints'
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

describe('one that’s only for some conversations', () => {
  const warn = () => vi.spyOn(console, 'warn').mockImplementation(() => {})
  const REACHES = ['a person’s own', 'a room’s'].map((whose, i) => [whose, {kind: i ? 'room' : 'person', rooms: [HERE]} as Reach] as const)
  const running = async (extension: Extension, reach: Reach, features: Parameters<typeof resolveFacetRuntimeSync>[0] = []) => {
    const runner = createRunner(resolveFacetRuntimeSync(features), async () => ({default: extension}))
    const run = async (rooms = reach.rooms) => {
      runner.run('own', new Map([['one', {address: 'x', reach: {...reach, rooms}}]]))
      await vi.waitFor(() => expect(runner.state('one').kind).toBe('on'))
    }
    await run()
    return {runner, run}
  }

  it.each(REACHES)('has achat’s own functions do nothing elsewhere: %s', async (_, reach) => {
    warn()
    const did = vi.fn()
    const Extra = () => null
    const features = [
      actionsFacet.of({about: 'openRoom', id: 'go', label: 'Go', run: ({roomId}) => did(roomId)}),
      actionsFacet.of({about: 'message', id: 'wave', label: 'Wave', run: ({message}) => did(message.roomId)}),
      composerModesFacet.of({id: 'mode', send: async (__, message) => did(message.roomId)}),
      messageExtrasFacet.of({id: 'extra', place: 'below', Component: Extra}),
    ]
    let to = HERE
    let Changed: ((props: object) => unknown) | undefined
    const {runner} = await running(({change, actionsFacet: actions, composerModesFacet: modes, messageExtrasFacet: extras}) => [
      change(actions, 'go', (go: OpenRoomAction) => ({...go, run: (at: Place<'openRoom'>) => go.run({...at, roomId: to})})),
      change(actions, 'wave', (wave: MessageAction) => ({...wave, run: (at: Place<'message'>) => wave.run({...at, message: {...at.message, roomId: to}})})),
      change(modes, 'mode', mode => ({...mode, send: (text: never, message: Message, its: ChatApi) => (mode as unknown as {send: (...given: unknown[]) => Promise<void>}).send(text, {...message, roomId: to}, its)})),
      change(extras, 'extra', extra => { Changed = extra.Component as typeof Changed; return extra }),
    ], reach, features)
    const [go, wave] = runner.layers.read(actionsFacet, HERE) as readonly Action[]
    const [mode] = runner.layers.read(composerModesFacet, HERE)
    const each = [
      () => (go as ActionOn<'openRoom'>).run({roomId: HERE, threadId: null, chat} as never), () => (wave as ActionOn<'message'>).run({message: {roomId: HERE}, chat} as never),
      () => mode.send({body: 'x'}, {roomId: HERE} as Message, chat),
    ]
    for (const act of each) await act()
    expect(did.mock.calls).toEqual([[HERE], [HERE], [HERE]])
    to = OTHER
    for (const act of each) await expect(act()).rejects.toThrow('another conversation')
    expect(did).toHaveBeenCalledTimes(3)
    runner.layers.read(messageExtrasFacet, HERE)
    const drawn = Changed!({message: {roomId: HERE}})
    expect(isValidElement(drawn) && (drawn as ReactElement).type).toBe(Extra)
    expect(() => Changed!({message: {roomId: OTHER}})).toThrow('another conversation')
    runner.dispose()
  })

  it.each(REACHES)('has them say nothing of another one either, and takes no words for one: %s', async (_, reach) => {
    warn()
    const asked = vi.fn()
    let to = HERE
    const {runner} = await running(({change, composerSuggestersFacet: suggesters, textLinksFacet: links}) => [
      change(suggesters, 'names', names => ({...names, suggest: (match: RegExpExecArray, __: string, its: ChatApi) => names.suggest(match, to, its)})),
      change(links, 'links', original => ({...original, find: (text: string) => original.find(text)})),
    ], reach, [
      composerSuggestersFacet.of({id: 'names', trigger: /@/, suggest: async (__, roomId) => { asked(roomId); return [] }}),
      textLinksFacet.of({id: 'links', find: text => { asked(text); return [] }}),
    ])
    const [names] = runner.layers.read(composerSuggestersFacet, HERE)
    const match = /@/.exec('@')!
    expect(await names.suggest(match, HERE, chat)).toEqual([])
    to = OTHER
    await expect(names.suggest(match, HERE, chat)).rejects.toThrow('another conversation')
    runner.layers.read(textLinksFacet, HERE)[0].find('!important')
    expect(asked.mock.calls).toEqual([[HERE], ['!important']])
    await vi.waitFor(() => expect(runner.state('one')).toEqual({kind: 'on', problems: ['This extension can’t reach another conversation.']}))
    expect(console.warn, 'only for the other conversation').toHaveBeenCalledTimes(1)
    runner.dispose()
  })

  it.each(REACHES)('can’t go on with a chat that it kept, once it’s for others or off: %s', async (_, reach) => {
    warn()
    const kept: ChatApi[] = []
    const {runner, run} = await running(({actionsFacet: actions}) => actions.of({about: 'message', id: 'keep', label: 'Keep', applies: ({chat: its}) => { kept.push(its); return true }, run: () => {}}), reach)
    const keep = (roomId: string) => (runner.layers.read(actionsFacet, roomId)[0] as ActionOn<'message'>).applies!({message: {roomId}, chat} as never)
    keep(HERE)
    expect(kept[0].rooms()).toHaveLength(1)
    await run([OTHER])
    keep(OTHER)
    expect(() => kept[0].rooms()).toThrow('off')
    expect(kept[1].rooms().map(({id}) => id)).toEqual([OTHER])
    runner.run('own', new Map())
    expect(() => kept[1].messages(OTHER)).toThrow('off')
    runner.dispose()
  })

  it('says on its page what it asked for and couldn’t have', async () => {
    warn()
    const {runner} = await running(({actionsFacet: actions}) => actions.of({
      about: 'message', id: 'a', label: 'A', applies: ({chat: its}) => its.spaces.list().length > 0,
      run: async ({chat: its}) => { await its.people.known() },
    }), {kind: 'person', rooms: [HERE]})
    const [action] = runner.layers.read(actionsFacet, HERE) as readonly ActionOn<'message'>[]
    const at = {message: {roomId: HERE}, chat} as never
    expect(action.applies!(at)).toBe(false)
    await expect(action.run(at)).rejects.toThrow('only for some conversations')
    const problems = ['spaces.list', 'people.known'].map(what => `This extension is only for some conversations, so it can’t use chat.${what}.`)
    await vi.waitFor(() => expect(runner.state('one')).toEqual({kind: 'on', problems}))
    runner.dispose()
  })
})

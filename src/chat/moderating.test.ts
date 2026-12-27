import {expect, it, vi} from 'vitest'
import {createChanges} from './changes'
import type {Message} from './api'
import type {ChatCore} from './core'
import {fakeEngine} from './engine.testing'
import {createModerating} from './moderating'

const ROOM = '!r:x'
const settle = () => new Promise(resolve => setTimeout(resolve))
/** `answers` are what the engine says one after the other, the last one from then on. */
const setUp = (...answers: (boolean | Error | Promise<boolean>)[]) => {
  const permissions = vi.fn(async () => {
    const answer = await (answers.length > 1 ? answers.shift()! : answers[0])
    if (answer instanceof Error) throw answer
    return {can_redact_others: answer}
  })
  const unsubscribe = vi.fn(async () => null)
  const {engine, emit, listeners} = fakeEngine({members: {permissions, subscribe: async () => ({subscription: 7, members: []})}, timeline: {unsubscribe}})
  let gap: (roomId: string) => void = () => {}
  const [changed, endings] = [vi.fn(async () => {}), [] as (() => void)[]]
  const core = {engine, changed, onGap: (act: typeof gap) => { gap = act }, onDispose: (act: () => void) => endings.push(act)} as unknown as ChatCore
  return {moderating: createModerating(core), permissions, unsubscribe, changed, listeners, emit, gap: (id: string) => gap(id), end: () => endings.forEach(act => act())}
}

it('knows whether you may delete what others wrote, once the room is open', async () => {
  const {moderating, changed} = setUp(true)
  expect(moderating.mayDeleteOthers(ROOM)).toBe(false)
  moderating.follow(ROOM)
  await vi.waitFor(() => expect(moderating.mayDeleteOthers(ROOM)).toBe(true))
  expect(changed).toHaveBeenCalledOnce()
  expect(moderating.mayDeleteOthers('!other:x')).toBe(false)
})

it.each<[string, (now: ReturnType<typeof setUp>) => void]>([
  ['roles change', ({emit}) => emit({type: 'members_changed', subscription: 7})],
  ['more happened than one sync brings', ({gap}) => gap(ROOM)],
  ['the connection comes back', ({emit}) => emit({type: 'sync_status', state: 'live'})],
])('asks again when %s', async (_, happen) => {
  const now = setUp(true, true, false)
  now.moderating.follow(ROOM)
  await vi.waitFor(() => expect(now.permissions).toHaveBeenCalledTimes(2)) // at once, and when changes are followed
  await settle()
  expect(now.moderating.mayDeleteOthers(ROOM)).toBe(true)
  happen(now)
  await vi.waitFor(() => expect(now.moderating.mayDeleteOthers(ROOM)).toBe(false))
  expect(now.changed).toHaveBeenCalledTimes(2)
})

it('goes by the newest question, whichever answer comes last', async () => {
  let late: (may: boolean) => void = () => {}
  const {moderating, permissions} = setUp(new Promise(resolve => { late = resolve }), false)
  moderating.follow(ROOM)
  await vi.waitFor(() => expect(permissions).toHaveBeenCalledTimes(2))
  await settle()
  late(true)
  await settle()
  expect(moderating.mayDeleteOthers(ROOM)).toBe(false)
})

it('keeps what it knew when it can’t ask, and forgets it with the room', async () => {
  const {moderating, emit, unsubscribe, listeners, end} = setUp(true, true, new Error('no'))
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  moderating.follow(ROOM)
  moderating.follow(ROOM)
  await settle()
  emit({type: 'sync_status', state: 'live'})
  await settle()
  expect(moderating.mayDeleteOthers(ROOM)).toBe(true)
  const before = listeners.size
  moderating.leave(ROOM)
  await vi.waitFor(() => expect(unsubscribe).toHaveBeenCalledExactlyOnceWith({subscription: 7}))
  expect([moderating.mayDeleteOthers(ROOM), listeners.size]).toEqual([false, before - 1])
  end()
  expect(listeners.size).toBe(0)
  vi.restoreAllMocks()
})

it.each<[string, Partial<Message>, [asMember: boolean, asAdmin: boolean]]>([
  ['yours', {mine: true}, [true, true]],
  ['somebody else’s', {mine: false}, [false, true]],
  ['one that can’t be read', {mine: false, kind: 'undecryptable'}, [false, true]],
  ['one that is deleted', {mine: false, kind: 'deleted'}, [false, false]],
  ['one that isn’t sent yet', {mine: true, status: 'sending'}, [false, false]],
])('offers to delete %s', (_, over, expected) => {
  const message = {id: '1', eventId: '$1', roomId: ROOM, kind: 'm.text', status: 'sent', ...over} as Message
  const canDelete = (may: boolean) => createChanges({engine: {rpc: {}}} as unknown as ChatCore, {begin: vi.fn(), mayDeleteOthers: roomId => roomId === ROOM && may}).canDelete(message)
  expect([canDelete(false), canDelete(true)]).toEqual(expected)
})

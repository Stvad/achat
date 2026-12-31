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
    return {can_redact_others: answer, can_pin: !answer}
  })
  const {engine, emit, listeners} = fakeEngine({members: {permissions}})
  let gap: (roomId: string) => void = () => {}
  const [changed, endings] = [vi.fn(async () => {}), [] as (() => void)[]]
  const core = {engine, changed, onGap: (act: typeof gap) => { gap = act }, onDispose: (act: () => void) => endings.push(act)} as unknown as ChatCore
  return {moderating: createModerating(core), permissions, changed, listeners, emit, gap: (id: string) => gap(id), end: () => endings.forEach(act => act())}
}

it('knows whether you may delete what others wrote, once the room is open', async () => {
  const {moderating, changed} = setUp(true)
  expect(moderating.mayDeleteOthers(ROOM)).toBe(false)
  moderating.look(ROOM)
  await vi.waitFor(() => expect(moderating.mayDeleteOthers(ROOM)).toBe(true))
  expect(changed).toHaveBeenCalledOnce()
  expect(moderating.mayDeleteOthers('!other:x')).toBe(false)
})

it('knows whether you may pin messages, apart from that', async () => {
  const {moderating, emit} = setUp(false, true)
  expect(moderating.mayPin(ROOM)).toBe(false)
  moderating.look(ROOM)
  await vi.waitFor(() => expect(moderating.mayPin(ROOM)).toBe(true))
  // The engine can have a room before it has all that says who may do what.
  emit({type: 'power_levels_changed', room_id: ROOM})
  await vi.waitFor(() => expect([moderating.mayPin(ROOM), moderating.mayDeleteOthers(ROOM)]).toEqual([false, true]))
})

it.each<[string, (now: ReturnType<typeof setUp>) => void]>([
  ['roles change', ({emit}) => emit({type: 'power_levels_changed', room_id: ROOM})],
  ['more happened than one sync brings', ({gap}) => gap(ROOM)],
  ['the connection comes back', ({emit}) => emit({type: 'sync_status', state: 'live'})],
])('asks again when %s', async (_, happen) => {
  const now = setUp(true, false)
  now.moderating.look(ROOM)
  await vi.waitFor(() => expect(now.moderating.mayDeleteOthers(ROOM)).toBe(true))
  happen(now)
  await vi.waitFor(() => expect(now.moderating.mayDeleteOthers(ROOM)).toBe(false))
  expect(now.changed).toHaveBeenCalledTimes(2)
})

it('goes by the newest question, whichever answer comes last', async () => {
  let late: (may: boolean) => void = () => {}
  const {moderating, permissions} = setUp(new Promise(resolve => { late = resolve }), false)
  moderating.look(ROOM)
  moderating.look(ROOM)
  expect(permissions).toHaveBeenCalledTimes(2)
  await settle()
  late(true)
  await settle()
  expect(moderating.mayDeleteOthers(ROOM)).toBe(false)
})

it('keeps what it knew when it can’t ask, and asks again when the room is opened again', async () => {
  const {moderating, emit, listeners, end} = setUp(true, new Error('no'), false)
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  moderating.look(ROOM)
  await settle()
  emit({type: 'sync_status', state: 'live'})
  await settle()
  expect(moderating.mayDeleteOthers(ROOM)).toBe(true)
  moderating.look(ROOM)
  await vi.waitFor(() => expect(moderating.mayDeleteOthers(ROOM)).toBe(false))
  end()
  expect(listeners.size).toBe(0)
  vi.restoreAllMocks()
})

it('asks again in a room that is still at hand only if that failed the last time', async () => {
  const {moderating, permissions} = setUp(new Error('no'), true)
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  moderating.look(ROOM)
  await settle()
  moderating.lookAgain(ROOM)
  await vi.waitFor(() => expect(moderating.mayDeleteOthers(ROOM)).toBe(true))
  moderating.lookAgain(ROOM)
  expect(permissions).toHaveBeenCalledTimes(2)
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
  const canDelete = (may: boolean) => createChanges({engine: {rpc: {}}} as unknown as ChatCore, {begin: vi.fn(), mayWrite: () => true, mayDeleteOthers: roomId => roomId === ROOM && may}).canDelete(message)
  expect([canDelete(false), canDelete(true)]).toEqual(expected)
})

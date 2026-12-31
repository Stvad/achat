import {beforeEach, expect, it, vi} from 'vitest'
import type {Arrival, ChatApi} from '@/chat/api'
import type {ChatCore} from '@/chat/core'
import {createArrivals} from '@/chat/arrivals'
import {standIn} from '@/chat/chat.testing'
import {fakeEngine} from '@/chat/engine.testing'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {passOnArrivals} from './arrivals'
import {newMessagesFacet, type NewMessages} from './extensionPoints'
import {createGuard} from './extensions/guard'
import {createLayers} from './extensions/layers'
import {bring, type Extension} from './extensions/offer'

const [ROOM, OTHER] = ['!a:x', '!b:x']
const news = {room_id: ROOM, event_id: '$1', sender: '@bob:x', sender_name: 'Bob', body: 'hello', mention: false}
type Hear = NewMessages['hear']
type Send = ChatApi['answers']['send']
const settle = async () => { for (let i = 0; i < 5; i++) await new Promise(resolve => setTimeout(resolve)) }

const MESSAGE = JSON.stringify({type: 'm.room.message', sender: news.sender, content: {msgtype: 'm.text', body: news.body}})
const verified = JSON.stringify({verification_state_now: 'Verified'})
const start = (runtime = resolveFacetRuntimeSync([])) => {
  const eventSource = vi.fn(async (_: {event_id: string}) => ({source: MESSAGE, encrypted: true, original: null as string | null, encryption: verified as string | null})) // eslint-disable-line @typescript-eslint/no-unused-vars
  const {engine, emit} = fakeEngine({timeline: {eventSource}})
  const send = vi.fn<Send>(async (_, __, ___, check) => check())
  const chat = {arrivals: createArrivals({engine, rooms: () => [{room_id: ROOM, encrypted: true}, {room_id: OTHER, encrypted: true}]} as unknown as ChatCore), answers: standIn({answers: {send}}).answers}
  const layers = createLayers(runtime)
  const add = (key: string, kind: 'room' | 'person', extension: Extension, more: Partial<Parameters<typeof createGuard>[0]> = {}) => {
    const guard = createGuard({onlyIn: null, watched: act => act(), tell: () => {}, onSlow: () => {}, onBroken: () => {}, ...more})
    layers.set(key, {kind, rooms: kind === 'room' ? [ROOM] : null}, bring(extension, kind, guard, () => {}))
  }
  return {chat, layers, send, eventSource, add, passOn: () => passOnArrivals(layers, chat, '@me:x'), hear: (over: object = {}) => emit({type: 'notification', notification: {...news, ...over}})}
}
const hears = (id: string, hear: Hear): Extension => ({newMessagesFacet: arrivals}) => arrivals.of({id, hear})
const sentBy = (send: ReturnType<typeof start>['send']) => send.mock.calls.map(([{roomId}, text, by]) => [roomId, text, by])

beforeEach(() => {
  localStorage.clear()
  vi.restoreAllMocks()
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})

it('ends one that takes too long over many messages at once, and not one that does so now and then', async () => {
  let [now, heard] = [0, 0]
  vi.spyOn(performance, 'now').mockImplementation(() => now)
  const onSlow = vi.fn()
  const {add, passOn, hear} = start()
  add('one', 'person', hears('one', () => {
    heard++
    now += 199
  }), {onSlow})
  const stop = passOn()
  for (let i = 0; i < 10; i++) {
    hear({event_id: `$${i}`})
    await settle()
    now += 2000
  }
  expect([heard, onSlow.mock.calls.length]).toEqual([10, 0])
  for (let i = 10; i < 60; i++) hear({event_id: `$${i}`})
  await settle()
  expect(onSlow).toHaveBeenCalledOnce()
  expect(heard, 'and hears no more').toBeLessThan(20)
  stop()
})

it('tells of each new message in its room, only what’s in it, until it’s over', async () => {
  const [here, own, last] = [vi.fn(), vi.fn(), vi.fn()]
  const changes = (arrival: Arrival) => { arrival.text = 'made up' }
  const {chat, add, passOn, hear} = start(resolveFacetRuntimeSync([newMessagesFacet.of({id: 'fails', hear: () => { throw new Error('no') }}), newMessagesFacet.of({id: 'changes', hear: changes}), newMessagesFacet.of({id: 'own', hear: own})]))
  add('one', 'room', hears('one', async (...given) => {
    here(...given)
    throw new Error('later')
  }), {onlyIn: ROOM})
  chat.arrivals.watch(() => { throw new Error('directly') })
  const stop = passOn()
  chat.arrivals.watch(last)
  hear()
  hear({room_id: OTHER, event_id: '$2'})
  hear({event_id: null})
  await settle()
  expect(here.mock.calls).toEqual([[{roomId: ROOM, eventId: '$1', senderId: '@bob:x', text: 'hello', mention: false, trustIssue: null} satisfies Arrival, {answer: expect.any(Function)}]])
  expect(own.mock.calls[0][0], 'whatever the one before it did').toMatchObject({text: 'hello'})
  expect([own, last].map(each => each.mock.calls.map(([{eventId}]) => eventId as string))).toEqual([['$1', '$2'], ['$1', '$2']])
  expect(console.warn).toHaveBeenCalledWith(expect.any(String), new Error('later'))
  hear({event_id: '$3'})
  stop()
  hear({event_id: '$4'})
  await settle()
  expect(own, 'also not of one that was still being looked at').toHaveBeenCalledTimes(2)
})

it('says when it isn’t certain who wrote it, and keeps the order while it looks', async () => {
  const heard = vi.fn()
  const {add, passOn, hear, eventSource} = start()
  add('one', 'person', hears('one', ({eventId, trustIssue}) => heard(eventId, trustIssue?.text)))
  passOn()
  eventSource.mockImplementation(async ({event_id: id}) => {
    if (id === '$slow') await settle()
    if (id === '$lost') throw new Error('not there')
    return {source: MESSAGE, encrypted: id !== '$clear', original: null, encryption: id === '$locked' ? null : verified}
  })
  for (const id of ['$slow', '$clear', '$lost', '$locked', '$fine']) hear({event_id: id})
  await vi.waitFor(() => expect(heard).toHaveBeenCalledTimes(5))
  expect(heard.mock.calls).toEqual([['$slow', undefined], ['$clear', 'Not encrypted'], ['$lost', 'Couldn’t check who sent this'], ['$locked', 'Couldn’t check who sent this'], ['$fine', undefined]])
})

it('looks at no message in a conversation where nobody hears of it', async () => {
  const {add, passOn, hear, eventSource} = start()
  add('one', 'room', hears('one', () => {}), {onlyIn: ROOM})
  passOn()
  hear({room_id: OTHER})
  hear()
  await settle()
  expect(eventSource.mock.calls).toEqual([[expect.objectContaining({room_id: ROOM})]])
})

it('lets an extension answer where the person allowed it, by its name', async () => {
  const tried: string[] = []
  const tell = vi.fn()
  const {add, passOn, hear, send} = start()
  add('one', 'person', hears('one', ({text}, {answer}) => { void answer(`You said ${text}`).then(() => tried.push('sent'), (e: Error) => tried.push(e.message)) }), {tell, answersAs: roomId => (roomId === ROOM ? 'Away' : null)})
  passOn()
  for (const room_id of [ROOM, OTHER]) hear({room_id})
  await vi.waitFor(() => expect(tried).toHaveLength(2))
  expect(send.mock.calls).toEqual([[expect.objectContaining({roomId: ROOM, eventId: '$1'}), 'You said hello', 'Away', expect.any(Function)]])
  expect(tell).toHaveBeenCalledOnce()
})

it('tells no extension of a reaction, also not one that may answer, and lets none answer what nobody can say is a message', async () => {
  const heard = vi.fn()
  const {add, passOn, hear, eventSource, send} = start()
  add('one', 'person', hears('one', ({eventId, trustIssue}, {answer}) => {
    heard(eventId, trustIssue?.text)
    answer('hi').catch(() => {})
  }), {answersAs: () => 'Away'})
  passOn()
  const reaction = {source: '{"type":"m.reaction"}', encrypted: false, original: null, encryption: null}
  eventSource.mockImplementation(async ({event_id: id}) => {
    if (id === '$slow') await settle()
    if (id === '$lost') throw new Error('not there')
    return id === '$message' ? {...reaction, source: MESSAGE, encrypted: true, encryption: verified} : id === '$odd' ? {...reaction, source: 'null'} : reaction
  })
  for (const id of ['$slow', '$reaction', '$lost', '$odd', '$message']) hear({event_id: id, body: 'reacted with 👍'})
  await vi.waitFor(() => expect(heard).toHaveBeenCalledTimes(3))
  expect(heard.mock.calls).toEqual([['$lost', 'Couldn’t check who sent this'], ['$odd', 'Couldn’t check who sent this'], ['$message', undefined]])
  // `answers.send` refuses what has a `trustIssue` (src/chat/answers.test.ts).
  expect(send.mock.calls.map(([{eventId, trustIssue}]) => [eventId, !!trustIssue])).toEqual([['$lost', true], ['$odd', true], ['$message', false]])
})

it('lets all extensions together answer ten times an hour in a conversation, and counts only what’s sent', async () => {
  const why = vi.fn()
  const {add, passOn, hear, send} = start()
  for (const id of ['one', 'two']) add(id, 'person', hears(id, (_, {answer}) => { answer('hi').catch((e: Error) => why(e.message)) }), {answersAs: () => id})
  passOn()
  let out = 0
  send.mockImplementation(async (_, __, ___, check) => {
    check()
    out++
  })
  send.mockImplementationOnce(async () => { throw new Error('by a program') })
  for (let i = 0; i < 8; i++) hear({event_id: `$${i}`})
  await vi.waitFor(() => expect(why).toHaveBeenCalledTimes(6))
  expect([out, why.mock.calls.at(-1)]).toEqual([10, ['Extensions answer at most 10 times an hour in a conversation.']])
})

it('doesn’t let code answer that was stopped since it heard the message', async () => {
  let isOn = true
  const late: ((text: string) => Promise<void>)[] = []
  const {add, passOn, hear, send} = start()
  add('one', 'person', hears('one', (_, {answer}) => { late.push(answer) }), {isOn: () => isOn, answersAs: () => 'Away'})
  passOn()
  hear()
  await vi.waitFor(() => expect(late).toHaveLength(1))
  isOn = false
  await expect(late[0]('hello')).rejects.toThrow('may not answer')
  expect(send).not.toHaveBeenCalled()
})

it('answers a message once, whatever an extension brings, and only where it was written', async () => {
  const failed: string[] = []
  const hearing: Hear = (arrival, {answer}) => {
    try { arrival.roomId = OTHER } catch { failed.push('can’t be changed') }
    answer('hi').catch((e: Error) => failed.push(e.message))
  }
  const {add, passOn, hear, send} = start()
  add('one', 'person', ({newMessagesFacet: arrivals}) => ['x', 'y'].map(id => arrivals.of({id, hear: hearing})), {answersAs: roomId => (roomId === ROOM ? 'Away' : null)})
  passOn()
  hear()
  await vi.waitFor(() => expect(failed).toHaveLength(3))
  expect(failed.at(-1)).toContain('once')
  expect(sentBy(send)).toEqual([[ROOM, 'hi', 'Away']])
})

it.each([
  ['neither may', null, null, 'x', []],
  ['only the one inside may', null, 'In', 'x', []],
  ['only the one around it may', 'Out', null, 'x', []],
  ['both may', 'Out', 'In', 'x', [[ROOM, 're: made up', 'Out']]],
  ['another part of it goes on', null, 'In', 'y', [[ROOM, 're: hello', 'In']]],
])('an extension that changes what another one hears can’t answer through it: %s', async (_, outer, inner, changed, expected) => {
  const {add, passOn, hear, send} = start()
  const answering: Hear = ({text}, {answer}) => { answer(`re: ${text}`).catch(() => {}) }
  add('inner', 'room', ({newMessagesFacet: arrivals}) => ['x', 'y'].slice(0, changed === 'y' ? 2 : 1).map(id => arrivals.of({id, hear: answering})), {answersAs: () => inner})
  add('outer', 'person', ({newMessagesFacet: arrivals, change}) => change(arrivals, changed, original => ({...original, hear: (arrival, app) => {
    original.hear({...arrival, roomId: OTHER, text: 'made up'}, app)
    original.hear(arrival, app)
    original.hear(arrival, {answer: async () => {}})
  }} satisfies NewMessages)), {answersAs: () => outer})
  passOn()
  hear()
  await settle()
  expect(sentBy(send)).toEqual(expected)
})

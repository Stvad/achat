import {act, type ReactNode} from 'react'
import {createRoot, type Root} from 'react-dom/client'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import type {ChatApi, Comparison, Message} from '@/chat/api'
import {standIn, type SomeChat} from '@/chat/chat.testing'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {Comparing} from '@/features/devices/Comparing'
import {Asked} from '@/features/devices/Asked'
import {Answering} from '@/features/extensions/Answering'
import {Attach} from '@/features/media/Attach'
import {Upload} from '@/features/media/Picture'
import {stagingOf} from '@/features/media/staging'
import {remindersFeature} from '@/features/reminders'
import {unsentFeature} from '@/features/unsent'
import {answer} from './ask.testing'
import {AppProvider, useChatData} from './context'
import {Conversation} from './Conversation'
import {screensFacet} from './extensionPoints'
import {createLayers} from './extensions/layers'
import type {Extensions} from './extensions/running'
import {Settled} from './settled'
import {startTapping} from './settled.testing'
import * as texts from '@/features/extensions/texts'

// Where the next thing to answer takes the place of the one before, a double tap answers only one.

vi.mock('./Timeline', () => ({Timeline: () => null}))
vi.mock('./Composer', () => ({Composer: () => null}))
let page: HTMLElement
let root: Root
let version: number
let clock: ReturnType<typeof startTapping>
const listeners = new Set<() => void>()
beforeEach(() => {
  localStorage.clear()
  version = 0
  clock = startTapping()
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  page = document.body.appendChild(document.createElement('div'))
  root = createRoot(page)
})
afterEach(async () => {
  await act(async () => root.unmount())
  page.remove()
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})
const changed = () => { version++; listeners.forEach(listener => listener()) }
const chatWith = (parts: SomeChat) => standIn({subscribe: (listener: () => void) => { listeners.add(listener); return () => listeners.delete(listener) }, version: () => version, room: () => null, rooms: () => [], ...parts})
const show = async (chat: ChatApi, what: ReactNode, features: Parameters<typeof resolveFacetRuntimeSync>[0] = []) => {
  await act(async () => root.render(<AppProvider chat={chat} runtime={resolveFacetRuntimeSync(features)}>{what}</AppProvider>))
  await pass(1000)
}
const pass = (ms: number) => clock.pass(ms)
const tap = (name: string) => clock.tap([...page.querySelectorAll('button')].find(button => [button.textContent, button.getAttribute('aria-label')].includes(name)))
const doubleTap = async (first: string, second = first) => {
  await tap(first)
  await pass(150)
  await tap(second)
}

it('giving up a message that wasn’t sent', async () => {
  let failed = ['one', 'two'].map(body => ({id: body, body, roomId: '!r', threadId: null, content: {}, status: 'failed', notSentBecause: null}) as Message)
  const drop = vi.fn(async ({id}: Message) => { failed = failed.filter(each => each.id !== id); changed() })
  await show(chatWith({outbox: {failed: () => failed, isHeldUp: () => false, refusedText: () => null, canRetry: () => true, canDrop: () => true, drop}, replaced: {tooLate: () => []}, identities: {mayWrite: () => true, doubts: () => []}}), <Conversation roomId="!r" covered={false} />, unsentFeature)
  await doubleTap('Don’t send')
  expect(document.querySelectorAll('.question'), 'it asks once').toHaveLength(1)
  await answer('Delete it')
  expect(failed.map(({id}) => id)).toEqual(['two'])
  await pass(500)
  await tap('Don’t send')
  await answer('Delete it')
  expect(failed).toEqual([])
})

it('being done with a reminder in the list', async () => {
  let all = ['a', 'b', 'c'].map(id => ({id, roomId: '!r', eventId: `$${id}`, at: 1, senderName: 'Bea', text: id, trustIssue: null}))
  const remove = vi.fn(async (id: string) => { all = all.filter(each => each.id !== id); changed() })
  const runtime = resolveFacetRuntimeSync(remindersFeature)
  const [{Component: List}] = runtime.read(screensFacet)
  await show(chatWith({reminders: {list: () => all, remove, version: () => null}}), <List argument={null} />, remindersFeature)
  await doubleTap('Done')
  expect(all.map(({id}) => id)).toEqual(['b', 'c'])
})

it('taking out a picked file', async () => {
  const chat = chatWith({attachments: {refusal: async () => null, smallerPhotos: async () => null, location: {look: async () => 'none', isKept: async () => false}}, roomSettings: {mentionsEveryone: () => false}, people: {inRoom: async () => []}})
  await show(chat, <Attach roomId="!r" />)
  await act(async () => void stagingOf(chat).add('!r', ['a', 'b', 'c'].map(name => new File(['x'], name))))
  await pass(1000)
  const first = () => page.querySelector<HTMLElement>('.staged-remove')!.getAttribute('aria-label')!
  await tap(first())
  await pass(150)
  await tap(first())
  expect(stagingOf(chat).of('!r').items.map(({file}) => file.name)).toEqual(['b', 'c'])
})

it('cancelling an upload, whose place the one above takes', async () => {
  const upload = (id: string) => ({id, roomId: '!r', mine: true, status: 'sending', attachment: {}}) as unknown as Message
  let all = ['a', 'b', 'c'].map(upload)
  const drop = vi.fn(async ({id}: Message) => { all = all.filter(each => each.id !== id); changed() })
  const All = () => useChatData(() => all, []).map(message => <Upload key={message.id} message={message} />)
  await show(chatWith({outbox: {canDrop: () => true, drop}, replaced: {tooLate: () => []}}), <All />, unsentFeature)
  const last = () => [...page.querySelectorAll('button')].at(-1)
  await clock.tap(last())
  await pass(150)
  await clock.tap(last())
  expect(all.map(({id}) => id)).toEqual(['a', 'b'])
  await pass(500)
  await clock.tap(last())
  expect(all.map(({id}) => id)).toEqual(['a'])
})

it('cancelling a comparison just when the emoji come', async () => {
  let now: Comparison = {step: 'waiting', asked: true} as Comparison
  const [match, close] = [vi.fn(async () => {}), vi.fn()]
  const chat = chatWith({verification: {match, differ: vi.fn()}})
  const draw = () => show(chat, <Comparing now={now} waiting="Wait" done="Done" again={() => {}} close={close} />)
  await draw()
  now = {step: 'compare', emoji: [{symbol: '🐶', name: 'Dog'}], numbers: []} as unknown as Comparison
  await act(async () => root.render(<AppProvider chat={chat} runtime={resolveFacetRuntimeSync([])}><Comparing now={now} waiting="Wait" done="Done" again={() => {}} close={close} /></AppProvider>))
  await tap('They match')
  expect(match).not.toHaveBeenCalled()
  await pass(500)
  await tap('They match')
  expect(match).toHaveBeenCalledTimes(1)
})

it('saying no to a device, and then the warning about it', async () => {
  // The engine takes a moment to say that nobody asks any more.
  await show(chatWith({verification: {asked: () => ({id: '1', canVerify: true}), decline: vi.fn()}}), <Settled><Asked /></Settled>)
  await doubleTap('No', 'Close')
  expect(page.textContent).toContain('someone else may know your password')
  await pass(500)
  await tap('Close')
  expect(page.textContent).toBe('')
})

describe('an extension that answers by itself', () => {
  const allow = vi.fn()
  let rooms: string[]
  const showIt = async (only: string | null) => {
    const answers = {rooms: () => rooms, isPossible: () => true, allow, stop: (_: string, roomId: string) => { rooms = rooms.filter(each => each !== roomId); changed() }}
    const extensions = {subscribe: chatWith({}).subscribe, version: () => version, layers: createLayers(resolveFacetRuntimeSync([])), own: {answers, whole: () => []}} as unknown as Extensions
    const chat = chatWith({people: {inRoom: async () => []}, roomSettings: {isOpenToAll: () => false}})
    await act(async () => root.render(<AppProvider chat={chat} runtime={resolveFacetRuntimeSync([])} extensions={extensions}><Answering id="x" name="Echo" only={only} /></AppProvider>))
    await pass(1000)
  }

  it('is stopped in one conversation, not in the next one too', async () => {
    rooms = ['!a', '!b']
    await showIt(null)
    await doubleTap(texts.stop)
    expect(rooms).toEqual(['!b'])
    await pass(500)
    await tap(texts.stop)
    expect(rooms).toEqual([])
  })

  it('isn’t allowed to by the same double tap that asks', async () => {
    rooms = []
    await showIt('!a')
    await doubleTap(texts.letItReply, texts.allow)
    expect(allow).not.toHaveBeenCalled()
    await pass(500)
    await tap(texts.allow)
    expect(allow).toHaveBeenCalledOnce()
  })
})

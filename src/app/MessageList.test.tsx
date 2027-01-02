import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import type {Happening, Message, RoomSummary} from '@/chat/api'
import {standIn} from '@/chat/chat.testing'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {groupingFeature} from '@/features/grouping'
import {happeningsFeature} from '@/features/happenings'
import {mediaFeature} from '@/features/media'
import {formatTime} from './dates'
import {AppProvider} from './context'
import {messageExtrasFacet, messageRenderersFacet} from './extensionPoints'
import {createGuard} from './extensions/guard'
import {createLayers} from './extensions/layers'
import {bring, type Extension} from './extensions/offer'
import {createExtensions} from './extensions/running'
import {MessageList} from './MessageList'

beforeEach(() => void vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true))
afterEach(() => void vi.unstubAllGlobals())

/** How many others are there, if that's known, and how many are only invited. */
let there: number | null = 2
let invited = 0
beforeEach(() => {
  there = 2
  invited = 0
})
const others = () => (there === null ? null : Array.from({length: there + invited}, (_, i) => ({invited: i < invited})))
const from = (who: string, i: number) => ({id: `${i}`, eventId: `$${i}`, roomId: '!a:x', senderId: `@${who}:x`, senderName: who, mine: who === 'me', sentAt: i, body: `from ${who}`, status: 'sent'}) as Message

const show = async (room: Partial<RoomSummary>, ...senders: string[]) => showFrom(0, room, ...senders)
/** Without drawing those before `first`. */
const showFrom = async (first: number, room: Partial<RoomSummary>, ...senders: string[]) => {
  const all = senders.map(from)
  const chat = standIn({room: () => room, happenings: () => [], identities: {others}})
  const page = document.createElement('div')
  const root = createRoot(page)
  await act(async () => root.render(<AppProvider chat={chat} runtime={resolveFacetRuntimeSync([])}><MessageList roomId="!a:x" messages={all.slice(first)} rest={all.slice(0, first)} /></AppProvider>))
  const names = [...page.querySelectorAll('.sender')].map(name => `${name.textContent}${name.classList.contains('unseen') ? ', only to a screen reader' : ''}`)
  await act(async () => root.unmount())
  return names
}

it('says in a group who wrote', async () => {
  expect(await show({personId: null}, 'mika', 'mika', 'me', 'jonas')).toEqual(['mika', 'jonas'])
})

it('says it only to a screen reader in a chat with one person', async () => {
  expect(await show({personId: '@mika:x'}, 'mika', 'me', 'mika')).toEqual(['mika, only to a screen reader', 'mika, only to a screen reader'])
})

it('says who everyone is once a third person wrote there', async () => {
  expect(await show({personId: '@mika:x'}, 'mika', 'me', 'theo', 'mika')).toEqual(['mika', 'theo', 'mika'])
})

it('also if that person’s messages are too far back to be drawn', async () => {
  expect(await showFrom(2, {personId: '@mika:x'}, 'theo', 'me', 'mika')).toEqual(['mika'])
})

it('doesn’t name a photo that its sender hid, even where nothing can draw it', async () => {
  const chat = standIn({room: () => ({personId: null}), happenings: () => [], identities: {others}})
  const page = document.createElement('div')
  const root = createRoot(page)
  const photo = {...from('mika', 1), kind: 'm.image', body: 'they-marry.jpg', attachment: {filename: 'they-marry.jpg', spoiler: ''}} as Message
  await act(async () => root.render(<AppProvider chat={chat} runtime={resolveFacetRuntimeSync([])}><MessageList roomId="!a:x" messages={[photo]} rest={[]} unreadFrom={null} /></AppProvider>))
  expect(page.querySelector('.bubble')!.textContent).toContain('Hidden photo')
  expect(page.innerHTML).not.toContain('they-marry')
  await act(async () => root.unmount())
})

describe('how wide a bubble gets', () => {
  const widthOf = async (message: Partial<Message>, extension?: Extension) => {
    const runtime = resolveFacetRuntimeSync([messageRenderersFacet.of({id: 'text', matches: () => true, Component: ({message: {body}}) => <p>{body}</p>}), ...mediaFeature])
    const layers = createLayers(runtime)
    if (extension) layers.set('a', {kind: 'person', rooms: null}, bring(extension, 'person', createGuard({onlyIn: null, watched: act => act(), tell: () => {}, onSlow: () => {}, onBroken: () => {}}), () => {}))
    const extensions = {...createExtensions({runtime, userId: '@me:x', safe: false, load: async () => ({default: () => []})}), layers}
    const chat = standIn({room: () => ({personId: null}), happenings: () => [], identities: {others}, attachments: {blur: () => null}})
    const page = document.createElement('div')
    const root = createRoot(page)
    vi.stubGlobal('IntersectionObserver', class { observe() {} disconnect() {} })
    await act(async () => root.render(<AppProvider chat={chat} runtime={runtime} extensions={extensions}><MessageList roomId="!a:x" messages={[{...from('mika', 1), content: {}, ...message} as Message]} /></AppProvider>))
    const width = page.querySelector<HTMLElement>('.bubble')!.style.getPropertyValue('--bubble-width')
    await act(async () => root.unmount())
    return width
  }
  const attachment = {width: 900, height: 1600, spoiler: null, durationMs: null} as Message['attachment']

  it.each<[string, Partial<Message>, string]>([
    ['as wide as its picture', {kind: 'm.image', attachment}, '278px'], ['as its video', {kind: 'm.video', attachment}, '278px'],
    ['as a video whose size nobody said', {kind: 'm.video', attachment: {...attachment!, width: null, height: null}}, '288px'],
    ['as its words need', {kind: 'm.text'}, ''], ['and a sticker has no words', {kind: 'm.sticker', attachment}, ''],
  ])('is %s', async (_, message, width) => {
    expect(await widthOf(message)).toBe(width)
  })

  it.each<[string, () => unknown, string]>([
    ['a number', () => 300, '300px'], ['nothing', () => null, ''], ['no number', () => NaN, ''], ['something else', () => 'red', ''], ['a failure', () => { throw new Error('no') }, ''],
  ])('takes %s from an extension', async (_, bubbleWidth, width) => {
    expect(await widthOf({kind: 'm.text'}, ({messageRenderersFacet: renderers}) => renderers.of({id: 'x/mine', matches: () => true, Component: () => null, bubbleWidth: bubbleWidth as () => number}))).toBe(width)
  })

  it('and the chat is still there when an extension has pictures drawn of what has none', async () => {
    vi.spyOn(console, 'warn').mockReturnValue()
    vi.spyOn(console, 'error').mockReturnValue()
    expect(await widthOf({kind: 'm.text', attachment: null}, ({messageRenderersFacet: renderers, change}) => change(renderers, 'image', original => ({...original, matches: () => true})))).toBe('')
    vi.restoreAllMocks()
  })
})

describe('groups', () => {
  /** `rest` isn't drawn, and `before` was drawn first, in the same list. */
  const rows = async (room: Partial<RoomSummary>, messages: readonly Message[], runtime = resolveFacetRuntimeSync([groupingFeature, messageExtrasFacet.of({id: 'x', place: 'beside', Component: ({message}) => <i>{message.id}</i>})]), layers = createLayers(runtime), {unreadFrom = null, rest = [], before, happenings = []}: {unreadFrom?: string | null; rest?: readonly Message[]; before?: readonly Message[]; happenings?: readonly Happening[]} = {}) => {
    const chat = standIn({room: () => room, happenings: () => happenings, identities: {others}})
    const extensions = createExtensions({runtime, userId: '@me:x', safe: false, load: async () => ({default: () => []})})
    const page = document.createElement('div')
    const root = createRoot(page)
    for (const shown of before ? [before, messages] : [messages])
      await act(async () => root.render(<AppProvider chat={chat} runtime={runtime} extensions={{...extensions, layers}}><MessageList roomId="!a:x" messages={shown} rest={rest} unreadFrom={unreadFrom} /></AppProvider>))
    const found = [...page.querySelectorAll('.message')].map(row => `${row.classList.contains('starts') ? 'starts' : '-'}${row.classList.contains('has-beside') ? ', moved' : ''}${row.querySelector('.beside') ? `, beside: ${row.querySelector('.beside')!.textContent}` : ''}`)
    await act(async () => root.unmount())
    extensions.dispose()
    return found
  }
  const at = (who: string, minute: number) => ({...from(who, minute), sentAt: minute * 60_000})

  it('have what stands beside them once, at their first message, and all of theirs make room for it', async () => {
    expect(await rows({personId: null}, [at('mika', 1), at('mika', 2), at('me', 3), at('mika', 4)])).toEqual(['starts, moved, beside: 1', '-, moved', 'starts', 'starts, moved, beside: 4'])
  })

  it('have nothing beside them between two people, nor where nothing is there', async () => {
    expect(await rows({personId: '@mika:x'}, [at('mika', 1), at('me', 2)])).toEqual(['starts', 'starts'])
    expect(await rows({personId: null}, [at('mika', 1)], resolveFacetRuntimeSync([]))).toEqual(['starts'])
  })

  it('have nothing beside them where just one other person is there, or while that isn’t known, though the chat isn’t marked as one', async () => {
    for (there of [1, null]) {
      expect(await rows({personId: null}, [at('mika', 1), at('me', 2)])).toEqual(['starts', 'starts'])
      expect(await rows({personId: null}, [at('mika', 1), at('jonas', 2)]), 'somebody has left').toEqual(['starts, moved, beside: 1', 'starts, moved, beside: 2'])
    }
  })

  it('have nothing beside them while a third person is only invited', async () => {
    [there, invited] = [1, 1]
    expect(await rows({personId: null}, [at('mika', 1)])).toEqual(['starts'])
  })

  it('go on from a message that isn’t drawn, by whoever wrote it', async () => {
    there = 1
    expect(await rows({personId: null}, [at('mika', 2)], undefined, undefined, {rest: [at('mika', 1)]})).toEqual(['-'])
    expect(await rows({personId: null}, [at('mika', 2)], undefined, undefined, {rest: [at('jonas', 1)]})).toEqual(['starts, moved, beside: 2'])
  })

  it('are looked at again when a message gets another one before it', async () => {
    const [first, between, last] = [at('mika', 1), at('mika', 5), at('mika', 9)]
    expect(await rows({personId: null}, [first, last], resolveFacetRuntimeSync([groupingFeature]))).toEqual(['starts', 'starts'])
    expect(await rows({personId: null}, [first, between, last], resolveFacetRuntimeSync([groupingFeature]), undefined, {before: [first, last]})).toEqual(['starts', '-', '-'])
  })

  it('begin anew after a line for what happened, with the face and the name', async () => {
    const jonas = {id: '@jonas:x', name: 'jonas', me: false}
    const happenings: Happening[] = [{id: 'j', kind: 'joined', at: 2, person: jonas, by: jonas, name: null, after: '2'}]
    const runtime = resolveFacetRuntimeSync([groupingFeature, happeningsFeature, messageExtrasFacet.of({id: 'x', place: 'beside', Component: ({message}) => <i>{message.id}</i>})])
    expect(await rows({personId: null}, [at('mika', 1), at('mika', 2), at('mika', 3)], runtime, undefined, {happenings})).toEqual(['starts, moved, beside: 1', '-, moved', 'starts, moved, beside: 3'])
    expect(await rows({personId: null}, [at('mika', 3)], runtime, undefined, {happenings, rest: [at('mika', 2)]}), 'also the first that’s drawn').toEqual(['starts, moved, beside: 3'])
  })

  it('begin anew after a pause, and an extension can say when, but nobody’s words get under somebody else’s name', async () => {
    const all = [at('mika', 1), at('mika', 7), at('jonas', 8), at('mika', 8 + 24 * 60), at('mika', 9 + 24 * 60)]
    const runtime = resolveFacetRuntimeSync([groupingFeature])
    expect(await rows({personId: null}, all, runtime)).toEqual(['starts', 'starts', 'starts', 'starts', '-'])
    const layers = createLayers(runtime)
    const guard = createGuard({onlyIn: null, watched: act => act(), tell: () => {}, onSlow: () => {}, onBroken: () => {}})
    layers.set('calm', {kind: 'person', rooms: null}, bring(({change, messageGroupsFacet: groups}) => change(groups, 'after-a-pause', () => null), 'person', guard, () => {}))
    expect(await rows({personId: null}, all, runtime, layers)).toEqual(['starts', '-', 'starts', 'starts', '-'])
    const overNight = [at('mika', 1), at('mika', 1 + 24 * 60), at('mika', 2 + 24 * 60)]
    expect(await rows({personId: null}, overNight, runtime, layers), 'another day').toEqual(['starts', 'starts', '-'])
    expect(await rows({personId: null}, overNight.slice(1), runtime, layers, {unreadFrom: `$${2 + 24 * 60}`}), 'the line above new messages').toEqual(['starts', 'starts'])
    layers.set('calm', {kind: 'person', rooms: null}, bring(({messageGroupsFacet: groups}) => groups.of({id: 'each', begins: () => true}), 'person', guard, () => {}))
    expect(await rows({personId: null}, all, runtime, layers)).toEqual(all.map(() => 'starts'))
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    layers.set('calm', {kind: 'person', rooms: null}, bring(({messageGroupsFacet: groups}) => groups.of({id: 'fails', begins: () => { throw new Error('no') }}), 'person', guard, () => {}))
    expect(await rows({personId: null}, all, runtime, layers), 'one that fails changes nothing').toEqual(['starts', 'starts', 'starts', 'starts', '-'])
  })
})

it('says in place of the time that a message isn’t sent yet, as when it’s held back', async () => {
  const page = document.createElement('div')
  const root = createRoot(page)
  const chat = standIn({room: () => ({personId: null}), happenings: () => [], identities: {others}})
  const said = async (status: Message['status']) => {
    await act(async () => root.render(<AppProvider chat={chat} runtime={resolveFacetRuntimeSync([])}><MessageList roomId="!a:x" messages={[{...from('me', 1), status}]} rest={[]} /></AppProvider>))
    return page.querySelector('.meta')!.textContent
  }
  expect(await said('waiting')).toContain('Not sent yet. Trying again…')
  expect(await said('sending')).toContain('Sending…')
  expect(await said('sent')).toBe(formatTime(1))
  await act(async () => root.unmount())
})

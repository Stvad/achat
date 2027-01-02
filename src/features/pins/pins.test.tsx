import {act} from 'react'
import {createRoot, type Root} from 'react-dom/client'
import {afterEach, beforeEach, expect, it, onTestFinished, vi} from 'vitest'
import {AppProvider, useJumpTarget} from '@/app/context'
import {actionsFacet, messageExtrasFacet, panelsFacet, roomLinesFacet} from '@/app/extensionPoints'
import {MessageList} from '@/app/MessageList'
import {roomHref} from '@/app/route'
import {startTapping} from '@/app/settled.testing'
import {Shortcuts} from '@/app/shortcuts'
import {focusRow} from '@/app/shortcuts/focus'
import type {Message, Quote} from '@/chat/api'
import {standIn} from '@/chat/chat.testing'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {pinsFeature} from '.'

const ROOM = '!r:x'
const UNPIN = 'Unpin'
const runtime = resolveFacetRuntimeSync(pinsFeature)
const [{Component: Line}] = runtime.read(roomLinesFacet)
const [{Component: Panel}] = runtime.read(panelsFacet)
const [{Component: Mark}] = runtime.read(messageExtrasFacet)
const quote = (id: string, over: Partial<Quote> = {}): Quote => ({id, senderName: 'Bea', text: `words of ${id}`, picture: null, state: 'known', trustIssue: null, ...over})
const unknown = {senderName: null, text: '', state: 'unknown'} as const
const gone = {senderName: null, text: '', state: 'gone'} as const

let page: HTMLElement
let root: Root
let list: readonly Quote[] | null
let mayChange: boolean
let version = 0
/** What the timeline was asked to go to. */
let jump: ReturnType<typeof useJumpTarget>
const Timeline = () => {
  jump = useJumpTarget(ROOM)
  return null
}
const load = vi.fn<(message: {linked: readonly Quote[]}) => Promise<void>>(async () => {})
const [unpin, stop] = [vi.fn(async () => {}), vi.fn()]
const watch = vi.fn(() => stop)
const chat = standIn({
  version: () => version, live: () => true, replies: {load}, threads: {here: null, of: async () => null},
  pins: {list: () => list, watch, mayChange: () => mayChange, isPinned: ({eventId}: Message) => !!list?.some(({id}) => id === eventId), unpin},
})
const show = (what: 'line' | 'panel') => act(async () => {
  version++
  root.render(<AppProvider chat={chat} runtime={runtime}><Timeline />{what === 'line' ? <Line roomId={ROOM} /> : <Panel roomId={ROOM} argument={null} onClose={() => {}} />}</AppProvider>)
})
const loaded = () => [...new Set(load.mock.calls.flatMap(([{linked}]) => linked.map(({id}) => id)))]

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('IntersectionObserver', class {
    constructor(private readonly tell: (entries: object[]) => void) {}
    observe() { this.tell([{isIntersecting: true}]) }
    disconnect() {}
  })
  ;[list, mayChange] = [[], true]
  vi.clearAllMocks()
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

it('shows nothing where nothing is pinned, and still follows what is', async () => {
  for (const nothing of [null, []]) {
    list = nothing
    await show('line')
    expect(page.textContent).toBe('')
  }
  expect(watch).toHaveBeenCalledWith(ROOM)
  await act(async () => root.render(null))
  expect(stop).toHaveBeenCalledTimes(1)
})

it('shows the newest pin with who wrote it, its warning, and the way to all only if there are others', async () => {
  list = [quote('$b', {trustIssue: {text: 'Not encrypted', level: 'warning'}})]
  await show('line')
  expect(page.textContent).toBe('Beawords of $bNot encrypted')
  list = [...list, quote('$a')]
  await show('line')
  expect(page.querySelector('a')?.textContent).toBe('All 2')
  expect(loaded(), 'only what it shows').toEqual(['$b'])
})

it('goes on to the one before when the newest isn’t available', async () => {
  list = [quote('$c', gone), quote('$b', unknown), quote('$a', unknown)]
  await show('line')
  expect(page.textContent).toBe('Pinned messageAll 3')
  expect(loaded()).toEqual(['$b'])
})

it('says that something is pinned also when none of it can be shown', async () => {
  list = [quote('$a', gone)]
  await show('line')
  expect(page.textContent).toMatch(/can’t be shown here.*All 1/)
})

it('tries only a few of the newest, however many are pinned', async () => {
  const goneButOldest = (many: number) => [...Array.from({length: many}, (_, i) => quote(`$${i}`, gone)), quote('$old', unknown)]
  list = goneButOldest(4)
  await show('line')
  expect(loaded()).toEqual(['$old'])
  load.mockClear()
  list = goneButOldest(1400)
  await show('line')
  expect(page.textContent).toMatch(/can’t be shown here/)
  expect(loaded()).toEqual([])
})

it('leads to a pin from the line and from the list', async () => {
  const clock = startTapping()
  const before = location.hash
  onTestFinished(() => { location.hash = before })
  const tap = async (selector: string) => {
    await clock.pass(500)
    await clock.tap(page.querySelector(selector)!)
  }
  const asked = () => jump.jump?.eventId
  list = [quote('$b')]
  await show('line')
  await tap('.pinned-line button')
  expect(asked()).toBe('$b')
  await act(async () => jump.done(jump.jump!))
  await show('panel')
  await tap('.pinned-message')
  expect(asked()).toBe('$b')
})

it('lists all of them, and lets only who may unpin, also what’s gone', async () => {
  const clock = startTapping()
  list = [quote('$b'), quote('$a', gone)]
  await show('panel')
  expect([...page.querySelectorAll('li')].map(({textContent}) => textContent)).toEqual([`Beawords of $b${UNPIN}`, `This message isn’t available${UNPIN}`])
  const button = page.querySelectorAll('li .chip')[1]
  await clock.tap(button)
  expect(unpin, 'too soon after they came').not.toHaveBeenCalled()
  await clock.pass(500)
  await clock.tap(button)
  expect(unpin).toHaveBeenCalledWith({roomId: ROOM, eventId: '$a'})
  mayChange = false
  await show('panel')
  expect(page.textContent).not.toContain(UNPIN)
})

it('drops a tap right after words came that moved the buttons, and says why unpinning failed', async () => {
  const clock = startTapping()
  list = [quote('$b', unknown), quote('$a', {trustIssue: {text: 'Not encrypted', level: 'warning'}})]
  await show('panel')
  expect(page.textContent).toContain('Not encrypted')
  await clock.pass(500)
  list = [quote('$b'), list[1]]
  await show('panel')
  const [button] = page.querySelectorAll('li .chip')
  await clock.tap(button)
  expect(unpin).not.toHaveBeenCalled()
  await clock.pass(500)
  unpin.mockRejectedValueOnce(new Error('No connection'))
  await clock.tap(button)
  expect(page.querySelector('[role=alert]')?.textContent).toBe('No connection')
})

it('says how to pin only to who may', async () => {
  await show('panel')
  expect(page.textContent).toContain('Pin for everyone')
  mayChange = false
  await show('panel')
  expect(page.textContent).toBe('Nothing is pinned here.')
})

it('marks a pinned message where it was written', async () => {
  list = [quote('$a')]
  const mark = (eventId: string) => act(async () => root.render(<AppProvider chat={chat} runtime={runtime}><Mark message={{roomId: ROOM, eventId} as Message} /></AppProvider>))
  await mark('$a')
  expect(page.textContent).toBe('Pinned')
  await mark('$b')
  expect(page.textContent).toBe('')
})

it.each([
  ['somebody who may pin', true, ['Pin for everyone'], ['Unpin for everyone']],
  ['somebody who may not', false, [], []],
])('offers %s to pin what isn’t pinned, and to unpin what is', (_, may, forOthers, forPinned) => {
  const chat = standIn({pins: {canPin: ({eventId}) => may && eventId !== '$pinned', mayChange: () => may, isPinned: ({eventId}) => eventId === '$pinned'}})
  const actions = resolveFacetRuntimeSync(pinsFeature).read(actionsFacet)
  const offered = (eventId: string) => actions.flatMap(action => (action.about === 'message' && action.applies?.({message: {roomId: ROOM, eventId} as Message, chat} as never) ? [action.label] : []))
  expect([offered('$other'), offered('$pinned')]).toEqual([forOthers, forPinned])
})

it('P pins the message that has the focus, and unpins it', async () => {
  location.hash = roomHref(ROOM)
  const pinned = new Set<string | null>()
  const message = {id: '1', eventId: '$lamp', roomId: ROOM, senderId: '@b:x', senderName: 'Bea', sentAt: 1, body: 'and a lamp', status: 'sent', content: {}} as Message
  const pins = {
    canPin: ({eventId}: Message) => !pinned.has(eventId), mayChange: () => true, isPinned: ({eventId}: Pick<Message, 'eventId'>) => pinned.has(eventId),
    pin: async ({eventId}: Message) => void pinned.add(eventId), unpin: async ({eventId}: Message) => void pinned.delete(eventId),
  }
  const chat = standIn({pins, rooms: () => [], room: () => null, messages: () => [message], happenings: () => [], replaced: {before: () => null}, identities: {others: () => null}, joining: {addressIn: () => null}})
  await act(async () => root.render(<AppProvider chat={chat} runtime={runtime}><section className="conversation"><div className="timeline"><ol><MessageList roomId={ROOM} messages={[message]} /></ol></div></section><Shortcuts /></AppProvider>))
  const row = page.querySelector<HTMLElement>('.message')!
  const press = async () => {
    focusRow(row)
    await act(async () => void row.dispatchEvent(Object.defineProperty(new KeyboardEvent('keydown', {key: 'p', code: 'KeyP', bubbles: true, cancelable: true}), 'isTrusted', {value: true})))
    return [...pinned]
  }
  expect([await press(), await press()]).toEqual([['$lamp'], []])
})

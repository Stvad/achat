import {act} from 'react'
import {createRoot, type Root} from 'react-dom/client'
import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {AppProvider, type Extensions} from '@/app/context'
import {createLayers} from '@/app/extensions/layers'
import {startTapping} from '@/app/settled.testing'
import type {RoomExtension, RoomSummary} from '@/chat/api'
import {standIn} from '@/chat/chat.testing'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {Offer} from './Offer'

const CODE = '/** @name Quiet */\nexport default () => []'
let page: HTMLElement
let root: Root
let clock: ReturnType<typeof startTapping>
/** What the server says the conversation has, once it answers. */
let answer: (all: readonly RoomExtension[]) => void
const put = vi.fn(async (roomId: string) => ({id: 'q', eventId: `$new in ${roomId}`, addedBy: '@me:x'}))
const turnOn = vi.fn(async () => {})
const runtime = resolveFacetRuntimeSync([])
const closed = vi.fn()
const rooms = [{id: '!a:x', name: 'Lunch', encrypted: true, lastActivity: 1, unread: 0, preview: '', picture: null}] as unknown as RoomSummary[]
const button = (name: string) => [...page.querySelectorAll('button')].find(({textContent}) => textContent?.includes(name))!
const press = async (name: string) => {
  await clock.pass(1000)
  await clock.tap(button(name))
}
/** What the conversation has. Code is hashed on another thread, which takes as long as the computer lets it. */
const there = async (all: readonly RoomExtension[]) => {
  await act(async () => answer(all))
  await vi.waitFor(async () => {
    await clock.pass(0)
    expect(page.textContent).not.toContain('Looking at what this conversation has')
  }, {interval: 0, timeout: 2000})
}
beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.clearAllMocks()
  clock = startTapping()
  let known: Promise<readonly RoomExtension[]> | undefined
  const inMessage = async (_: string, {id}: RoomExtension) => {
    if (id === 'lost') throw new Error('Its code can’t be read.')
    return {source: `${CODE}\n// older`, name: 'Quiet', writtenBy: 'Bob', writer: {id: '@bob:x', mine: false}}
  }
  const chat = standIn({
    rooms: () => rooms, room: () => rooms[0], 
    roomExtensions: {
      mayChange: async () => true, current: () => (known ??= new Promise(resolve => { answer = resolve })), put,
      load: inMessage, look: inMessage,
    },
  })
  page = document.body.appendChild(document.createElement('main'))
  root = createRoot(page)
  const extensions = {own: {ofRooms: {turnOn}}, subscribe: () => () => {}, version: () => 0, layers: createLayers(runtime)} as unknown as Extensions
  await act(async () => root.render(<AppProvider chat={chat} runtime={runtime} extensions={extensions}><Offer name="Quiet" writer="Ann" insteadOf={{id: 'mine', hash: 'hash'}} load={async () => CODE} onClose={closed} /></AppProvider>))
  await press('Lunch')
})
afterEach(async () => {
  await act(async () => root.unmount())
  page.remove()
  location.hash = ''
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it('says whose one it takes the place of before anything is sent, and leads there afterwards', async () => {
  expect(page.textContent).toContain('Looking at what this conversation has…')
  expect(button('Offer it').disabled).toBe(true)
  const all = [{id: 'q', eventId: '$1', addedBy: '@bob:x'}, {id: 'lost', eventId: '$2', addedBy: '@bob:x'}]
  await there(all)
  expect(page.textContent).toContain('It takes the place of the one with this name that’s there, by Bob.')
  expect(page.textContent).toContain('They see that you added it, and not that it’s from a message of Ann.')
  expect(page.textContent).toContain('One extension of this conversation couldn’t be read.')
  await press('Show its code')
  expect(page.querySelector('pre')!.textContent).toBe(CODE)
  expect(put).not.toHaveBeenCalled()
  await press('Offer it')
  expect(put.mock.calls).toEqual([['!a:x', {name: 'Quiet', source: CODE}, 'q', all, expect.objectContaining({signal: expect.any(AbortSignal)}) as object]])
  expect(turnOn).toHaveBeenCalledExactlyOnceWith('!a:x', {id: 'q', eventId: '$new in !a:x', addedBy: '@me:x'}, CODE, {insteadOf: {id: 'mine', hash: 'hash'}, from: undefined, version: undefined, isNext: true})
  expect(closed).toHaveBeenCalledOnce()
  expect(decodeURIComponent(location.hash)).toContain('!a:x')
})

it('says so if it’s added beside several with its name', async () => {
  await there([{id: 'q', eventId: '$1', addedBy: '@bob:x'}, {id: 'r', eventId: '$2', addedBy: '@bob:x'}])
  expect(page.textContent).toContain('This conversation has several with this name already. Yours is added as another one.')
  expect(page.textContent).not.toContain('takes the place')
})

it('sends nothing once it’s closed, whatever comes then', async () => {
  await act(async () => root.render(null))
  await there([])
  expect(put).not.toHaveBeenCalled()
  expect(location.hash).toBe('')
})

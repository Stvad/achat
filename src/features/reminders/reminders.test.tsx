import {act} from 'react'
import {createRoot, type Root} from 'react-dom/client'
import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {AppProvider} from '@/app/context'
import {noticesFacet, sidePanelItemsFacet} from '@/app/extensionPoints'
import type {ChatApi, Reminder} from '@/chat/api'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {messagePushState} from '../messagePush'
import {remindersFeature} from '.'
import {TimeChoices} from './TimeChoices'

vi.mock('../messagePush', () => ({messagePushState: vi.fn(), subscribeToState: () => () => {}}))
vi.mock('../reminderPush', () => ({syncReminderPushes: async () => {}}))

const HOUR = 3_600_000
const [ON, OFF] = [{kind: 'on'}, {kind: 'off'}] as ReturnType<typeof messagePushState>[]
let reminders: Reminder[]
let listeners: Set<() => void>
let page: HTMLElement
let root: Root
let version: number
let list: {id: string; revision: number} | null

const changed = () => {
  version++
  listeners.forEach(listener => listener())
}
const remind = (id: string, at: number): Reminder => ({id, roomId: '!r', eventId: `$${id}`, at, senderName: 'Bea', text: `about ${id}`, trustIssue: null})
const chat = {
  subscribe: (listener: () => void) => {
    listeners.add(listener)
    return () => listeners.delete(listener)
  },
  version: () => version,
  room: () => ({name: 'Dinner'}),
  reminders: {
    list: () => reminders,
    version: () => list,
    prepare: vi.fn(async () => {}),
    remove: async (id: string) => {
      reminders = reminders.filter(reminder => reminder.id !== id)
      changed()
    },
  },
} as unknown as ChatApi

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.useFakeTimers({now: 0})
  reminders = []
  listeners = new Set()
  version = 0
  list = null
  vi.mocked(messagePushState).mockReturnValue(ON)
  page = document.body.appendChild(document.createElement('div'))
  root = createRoot(page)
})
afterEach(async () => {
  await act(async () => root.unmount())
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

const button = (words: string) => [...page.querySelectorAll('button')].find(({textContent}) => textContent!.startsWith(words))!
const show = () => {
  const runtime = resolveFacetRuntimeSync(remindersFeature)
  const [Due] = runtime.read(noticesFacet).map(({Component}) => Component)
  return act(async () => root.render(<AppProvider chat={chat} runtime={runtime}><Due /></AppProvider>))
}
const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms))

it('shows a reminder when it’s due, the oldest first, until it’s dealt with', async () => {
  reminders = [remind('a', 90_000), remind('b', 150_000), remind('c', HOUR)]
  await show()
  expect(page.textContent).toBe('')
  await pass(60_000)
  expect(page.textContent).toBe('')
  await pass(30_000)
  expect(page.textContent).toContain('Bea in Dinnerabout a')
  await pass(60_000)
  expect(page.textContent).toContain('about a')
  expect(page.textContent).toContain('1 more due')
  await act(async () => button('Done').click())
  expect(page.textContent).toContain('about b')
  await act(async () => { await chat.reminders.remove('b') })
  expect(page.textContent).toBe('')
})

it('notices what became due while a phone had stopped achat’s timers', async () => {
  reminders = [remind('a', HOUR)]
  await show()
  vi.setSystemTime(2 * HOUR)
  expect(page.textContent).toBe('')
  await act(async () => document.dispatchEvent(new Event('visibilitychange')))
  expect(page.textContent).toContain('about a')
})

it('shows the message’s warning with it', async () => {
  reminders = [{...remind('a', 0), trustIssue: {text: 'Not encrypted', level: 'warning'}}]
  await show()
  expect(page.textContent).toContain('Not encrypted')
})

const choose = (props: {onPick: (at: number) => Promise<void>; onDone: () => void}) =>
  act(async () => root.render(<AppProvider chat={chat} runtime={resolveFacetRuntimeSync([])}><TimeChoices current={undefined} {...props} /></AppProvider>))

it('doesn’t take someone back who has left while it was being saved', async () => {
  let finish = () => {}
  const onDone = vi.fn()
  await choose({onPick: () => new Promise<void>(resolve => { finish = resolve }), onDone})
  await act(async () => button('In an hour').click())
  expect(page.textContent).toContain('Saving…')
  await act(async () => root.render(null))
  await act(async () => finish())
  expect(onDone).not.toHaveBeenCalled()
})

it('means an hour from when it’s picked, not from when the choices were opened', async () => {
  const onPick = vi.fn(async () => {})
  await choose({onPick, onDone: () => {}})
  vi.setSystemTime(5 * HOUR)
  await act(async () => document.dispatchEvent(new Event('visibilitychange')))
  await act(async () => button('In an hour').click())
  expect(onPick).toHaveBeenCalledWith(6 * HOUR)
})

it('has a list made before the first reminder, but only by a device that wants to ring', async () => {
  const runtime = resolveFacetRuntimeSync(remindersFeature)
  const [Status] = runtime.read(sidePanelItemsFacet).map(({Component}) => Component)
  const start = async (state: typeof ON) => {
    vi.mocked(messagePushState).mockReturnValue(state)
    vi.mocked(chat.reminders.prepare).mockClear()
    await act(async () => root.render(null))
    await act(async () => root.render(<AppProvider chat={chat} runtime={runtime}><Status /></AppProvider>))
    return vi.mocked(chat.reminders.prepare).mock.calls.length
  }
  expect(await start(OFF)).toBe(0)
  expect(await start(ON)).toBe(1)
  list = {id: 'list', revision: 1}
  expect(await start(ON)).toBe(0)
})

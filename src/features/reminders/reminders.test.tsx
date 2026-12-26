import {act} from 'react'
import {createRoot, type Root} from 'react-dom/client'
import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {AppProvider} from '@/app/context'
import {noticesFacet} from '@/app/extensionPoints'
import type {ChatApi, Reminder} from '@/chat/api'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {remindersFeature} from '.'

const HOUR = 3_600_000
let reminders: Reminder[]
let listeners: Set<() => void>
let page: HTMLElement
let root: Root
let version: number

const changed = () => {
  version++
  listeners.forEach(listener => listener())
}
const remind = (id: string, at: number): Reminder => ({id, roomId: '!r', eventId: `$${id}`, at})
const chat = {
  subscribe: (listener: () => void) => {
    listeners.add(listener)
    return () => listeners.delete(listener)
  },
  version: () => version,
  room: () => ({name: 'Dinner'}),
  reminders: {
    list: () => reminders,
    message: async ({eventId}: Reminder) => ({id: eventId, state: 'known', senderName: 'Bea', text: `about ${eventId}`, trustIssue: null}),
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
  page = document.body.appendChild(document.createElement('div'))
  root = createRoot(page)
})
afterEach(async () => {
  await act(async () => root.unmount())
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

const show = () => {
  const runtime = resolveFacetRuntimeSync(remindersFeature)
  const [Due] = runtime.read(noticesFacet).map(({Component}) => Component)
  return act(async () => root.render(<AppProvider chat={chat} runtime={runtime}><Due /></AppProvider>))
}
const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms))

it('shows a reminder when it’s due, the oldest first, until it’s dealt with', async () => {
  reminders = [remind('a', HOUR), remind('b', 2 * HOUR), remind('c', 30 * 24 * HOUR)]
  await show()
  expect(page.textContent).toBe('')
  await pass(HOUR)
  expect(page.textContent).toContain('Bea in Dinnerabout $a')
  await pass(HOUR)
  expect(page.textContent).toContain('about $a')
  expect(page.textContent).toContain('1 more due')
  await act(async () => [...page.querySelectorAll('button')].find(button => button.textContent === 'Done')!.click())
  expect(page.textContent).toContain('about $b')
  await act(async () => { await chat.reminders.remove('b') })
  expect(page.textContent).toBe('')
  for (let day = 0; day < 30; day++) await pass(24 * HOUR) // longer than one timer can wait
  expect(page.textContent).toContain('about $c')
})

it('notices what became due while a phone had stopped achat’s timers', async () => {
  reminders = [remind('a', HOUR)]
  await show()
  vi.setSystemTime(2 * HOUR)
  expect(page.textContent).toBe('')
  await act(async () => document.dispatchEvent(new Event('visibilitychange')))
  expect(page.textContent).toContain('about $a')
})

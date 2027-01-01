import {act, type ComponentType} from 'react'
import {createRoot, type Root} from 'react-dom/client'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import {AppProvider} from '@/app/context'
import {backgroundFacet, messageExtrasFacet, noticesFacet, roomBannersFacet, screensFacet, settingsFacet} from '@/app/extensionPoints'
import {SECOND_TAP_MS} from '@/app/settled'
import type {Message, Reminder} from '@/chat/api'
import {standIn} from '@/chat/chat.testing'
import {createDevice} from '@/chat/drafts.testing'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {messagePushState, turnOnMessagePush} from '../messagePush'
import {syncReminderPushes} from '../reminderPush'
import {remindersFeature} from '.'
import {keepServerInformed} from './keepServerInformed'
import {TimeChoices} from './TimeChoices'

vi.mock('../messagePush', () => ({messagePushState: vi.fn(), turnOnMessagePush: vi.fn(async () => {}), subscribeToState: () => () => {}}))
vi.mock('../reminderPush', () => ({syncReminderPushes: vi.fn(async () => {})}))

const HOUR = 3_600_000
const [ON, OFF] = [{kind: 'on'}, {kind: 'off'}] as ReturnType<typeof messagePushState>[]
let reminders: Reminder[] | null
let listeners: Set<() => void>
let page: HTMLElement
let root: Root
let version: number
let list: {id: string; revision: number} | null
let isCopy: boolean
let device: ReturnType<typeof createDevice>

const changed = () => {
  version++
  listeners.forEach(listener => listener())
}
const remind = (id: string, at: number, roomId = '!r'): Reminder => ({id, roomId, eventId: `$${id}`, at, senderId: '@bea:x', senderName: 'Bea', text: `about ${id}`, picture: null, trustIssue: null})
const chat = standIn({
  subscribe: (listener: () => void) => {
    listeners.add(listener)
    return () => listeners.delete(listener)
  },
  version: () => version,
  room: () => ({name: 'Dinner'}),
  notifications: {session: 'DEVICE1'},
  get drafts() { return device.reopen() },
  reminders: {
    list: () => reminders,
    isCopy: () => isCopy,
    version: () => list,
    prepare: vi.fn(async () => {}),
    remove: async (id: string) => {
      reminders = reminders!.filter(reminder => reminder.id !== id)
      changed()
    },
    move: async (id: string, at: number) => {
      reminders = reminders!.map(reminder => (reminder.id === id ? {...reminder, at} : reminder))
      changed()
    },
  },
})

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.useFakeTimers({now: 0})
  reminders = []
  listeners = new Set()
  version = 0
  list = null
  isCopy = false
  device = createDevice()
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

it('shows in a chat only what’s due there, and doesn’t say where that is', async () => {
  reminders = [remind('a', 0, '!other'), remind('b', 0), remind('c', 0), remind('d', HOUR)]
  const runtime = resolveFacetRuntimeSync(remindersFeature)
  const [Banner] = runtime.read(roomBannersFacet).map(({Component}) => Component)
  const enter = (roomId: string) => act(async () => root.render(<AppProvider chat={chat} runtime={runtime}><Banner roomId={roomId} /></AppProvider>))
  await enter('!third')
  expect(page.textContent).toBe('')
  await enter('!r')
  const words = () => [...page.querySelectorAll('.reminded, .all-reminders')].map(({textContent}) => textContent)
  expect(words()).toEqual(['Beaabout b', '1 more due'])
  await act(async () => button('Done').click())
  expect(words()).toEqual(['Beaabout c', 'All reminders'])
  await act(async () => button('Done').click())
  expect(page.textContent, 'one of another chat is due').toBe('')
})

it('leads to the message and to all of them, and can be moved and removed there and in the list', async () => {
  reminders = [remind('a', HOUR), remind('b', 0)]
  const runtime = resolveFacetRuntimeSync(remindersFeature)
  const [[Settings], [Screen]] = [runtime.read(settingsFacet), runtime.read(screensFacet)].map(all => all.map(({Component}) => Component as ComponentType<{argument: null}>))
  const visit = (Page: ComponentType<{argument: null}>) => act(async () => root.render(<AppProvider chat={chat} runtime={runtime}><Page argument={null} /></AppProvider>))
  const linkIn = (selector: string) => decodeURIComponent(page.querySelector(selector)!.getAttribute('href')!)
  await show()
  expect([linkIn('.reminded'), linkIn('.all-reminders')]).toEqual(['#/room/!r/message/$b', '#/screen/reminders'])
  await act(async () => button('Change time').click())
  await act(async () => button('In 3 hours').click())
  expect(reminders.map(({id, at}) => [id, at])).toEqual([['a', HOUR], ['b', 3 * HOUR]])
  expect([page.querySelector('.reminder-due'), page.querySelector('dialog')]).toEqual([null, null])
  await visit(Settings)
  expect(page.textContent).toContain('2 reminders')
  expect(linkIn('a')).toBe('#/screen/reminders')
  await visit(Screen)
  expect([...page.querySelectorAll('.reminded')].map(({textContent}) => textContent)).toEqual(['Bea in Dinnerabout a', 'Bea in Dinnerabout b'])
  await pass(SECOND_TAP_MS)
  await act(async () => button('Change time').click())
  expect(page.querySelector('dialog')).not.toBeNull()
  await act(async () => button('In 3 hours').click())
  expect([page.querySelector('dialog'), reminders.find(({id}) => id === 'a')!.at > 3 * HOUR]).toEqual([null, true])
  await act(async () => button('Remove').click())
  await act(async () => { await chat.reminders.remove('b') })
  expect(page.textContent).toContain('No reminders.')
  await visit(Settings)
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

it('says on the message when it’s due, in words that don’t get old', async () => {
  reminders = [remind('a', 30 * HOUR)]
  const runtime = resolveFacetRuntimeSync(remindersFeature)
  const [Mark] = runtime.read(messageExtrasFacet).map(({Component}) => Component)
  const message = {roomId: '!r', eventId: '$a', threadId: null} as Message
  await act(async () => root.render(<AppProvider chat={chat} runtime={runtime}><Mark message={message} /></AppProvider>))
  expect(page.textContent).toContain('Tomorrow')
  vi.setSystemTime(24 * HOUR)
  await pass(60_000)
  expect(page.textContent).toContain('Today')
})

it('shows the message’s warning with it', async () => {
  reminders = [{...remind('a', 0), trustIssue: {text: 'Not encrypted', level: 'warning'}}]
  await show()
  expect(page.textContent).toContain('Not encrypted')
})

it('shows the little picture of a photo, which it has with it', async () => {
  reminders = [{...remind('a', 0), picture: {kind: 'm.video', jpeg: 'AAAA'}}]
  await show()
  expect(page.querySelector('.reminded img')?.getAttribute('src')).toBe('data:image/jpeg;base64,AAAA')
  expect(page.querySelector('.reminded svg'), 'a play sign').not.toBeNull()
  await act(async () => { reminders = [remind('a', 0)]; changed() })
  expect(page.querySelector('.tiny-picture')).toBeNull()
})

const choose = (props: {onPick: (at: number) => Promise<void>; onDone: () => void}) =>
  act(async () => root.render(<AppProvider chat={chat} runtime={resolveFacetRuntimeSync([])}><TimeChoices eventId="$a" current={undefined} {...props} /></AppProvider>))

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

it('offers to turn on notifications where they’re missing', async () => {
  const props = {onPick: async () => {}, onDone: () => {}}
  await choose(props)
  expect(button('Turn on notifications')).toBeUndefined()
  vi.mocked(messagePushState).mockReturnValue(OFF)
  await choose({...props})
  await act(async () => button('Turn on notifications').click())
  expect(turnOnMessagePush).toHaveBeenCalledWith(chat.notifications)
  vi.mocked(messagePushState).mockReturnValue({kind: 'blocked'})
  await choose({...props})
  expect(button('Turn on notifications'), 'only the phone’s settings help then').toBeUndefined()
})

describe('a time that isn’t saved yet', () => {
  const field = () => page.querySelector('input')!
  const type = (value: string) => act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field(), value)
    field().dispatchEvent(new Event('input', {bubbles: true}))
  })
  const reopen = async () => {
    await act(async () => root.unmount())
    root = createRoot(page)
  }
  const NEVER = {onPick: () => new Promise<void>(() => {}), onDone: () => {}}

  it('is there again after achat was closed, whether typed or being saved', async () => {
    await choose(NEVER)
    await type('2030-05-04T03:02')
    await reopen()
    await choose(NEVER)
    expect(field().value).toBe('2030-05-04T03:02')
    await act(async () => button('In an hour').click())
    await reopen()
    await choose(NEVER)
    expect(new Date(field().value).getTime()).toBe(HOUR)
  })

  it('is there to try again when it couldn’t be saved, and forgotten once it could', async () => {
    await choose({onPick: async () => { throw new Error('You’re offline.') }, onDone: () => {}})
    await type('2030-05-04T03:02')
    await act(async () => button('Set').click())
    expect(page.textContent).toContain('You’re offline.')
    expect(field().value).toBe('2030-05-04T03:02')
    await choose({onPick: async () => {}, onDone: () => {}})
    await act(async () => button('Set').click())
    expect(device.isEmpty()).toBe(true)
  })
})

describe('keeping the server informed, with nothing on the screen', () => {
  let end = () => {}
  const start = (state = ON) => {
    end()
    vi.mocked(messagePushState).mockReturnValue(state)
    vi.mocked(chat.reminders.prepare).mockClear()
    vi.mocked(syncReminderPushes).mockClear()
    end = keepServerInformed(chat)
  }
  const told = () => vi.mocked(syncReminderPushes).mock.calls.map(([planned]) => planned?.reminders.map(({id, at, roomName}) => [id, at, roomName]))
  afterEach(() => {
    end()
    end = () => {}
  })

  it('goes on for as long as somebody is signed in', () => {
    expect(resolveFacetRuntimeSync(remindersFeature).read(backgroundFacet)).toEqual([expect.objectContaining({start: keepServerInformed})])
  })

  it('has a list made before the first reminder, but only by a device that wants to ring', () => {
    start(OFF)
    expect(chat.reminders.prepare).toHaveBeenCalledTimes(0)
    start(ON)
    expect(chat.reminders.prepare).toHaveBeenCalledTimes(1)
    list = {id: 'list', revision: 1}
    start(ON)
    expect(chat.reminders.prepare).toHaveBeenCalledTimes(0)
  })

  it('tells it at the start, after each change, and when notifications are turned on or off', () => {
    list = {id: 'list', revision: 1}
    reminders = [remind('a', HOUR)]
    start(OFF)
    changed()
    expect(told()).toEqual([[['a', HOUR, 'Dinner']]])
    reminders = [remind('a', 2 * HOUR)]
    changed()
    expect(told().slice(1)).toEqual([[['a', 2 * HOUR, 'Dinner']]])
    vi.mocked(messagePushState).mockReturnValue(ON)
    changed()
    expect(told()).toHaveLength(3)
  })

  it('tells it again when achat comes back, in case that failed before', () => {
    list = {id: 'list', revision: 1}
    start()
    dispatchEvent(new Event('online'))
    document.dispatchEvent(new Event('visibilitychange'))
    expect(told()).toHaveLength(3)
  })

  it('does nothing by a list that may be outdated, until the server has answered', () => {
    list = {id: 'list', revision: 1}
    reminders = []
    isCopy = true
    start()
    dispatchEvent(new Event('online'))
    expect(told()).toEqual([])
    isCopy = false
    reminders = [remind('a', HOUR)]
    changed()
    expect(told()).toEqual([[['a', HOUR, 'Dinner']]])
  })

  it('says nothing while the reminders can’t be read, nor after the end', () => {
    reminders = null
    start()
    dispatchEvent(new Event('online'))
    expect(told()).toEqual([])
    reminders = []
    changed()
    expect(told()).toEqual([undefined])
    end()
    list = {id: 'list', revision: 1}
    changed()
    dispatchEvent(new Event('online'))
    expect(told()).toHaveLength(1)
  })
})

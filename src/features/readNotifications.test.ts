// When the app takes down what was read in threads (`followRooms` in messageNotifications.tsx), as it gets to know of that.
import {beforeEach, describe, expect, it, vi} from 'vitest'
import type {ChatApi} from '@/chat/api'
import {THERE_MS} from '@/app/attendance'
import {openPlace} from '@/app/openPlaces'
import {LAKE, pass, pretendBrowser, startFollowing} from './followRooms.testing'

let shown: {tag: string; data: object; close(): void}[]
let areRead: ReturnType<typeof vi.fn<ChatApi['notifications']['areRead']>>
/** How often anybody looked at what's on the screen. */
let looks: number
let news: ReturnType<ChatApi['threads']['news']>
beforeEach(() => {
  shown = [{tag: '!lake:x $boat', data: {roomId: '!lake:x', threadId: '$boat', arrived: '$2', ids: ['$1', '$2']}, close: () => { shown = [] }}]
  news = []
  areRead = vi.fn(async () => false)
  looks = 0
  return pretendBrowser({there: () => (looks++, shown)})
})
const start = () => startFollowing({threads: {news: () => news}, notifications: {areRead}})
const see = (state: 'visible' | 'hidden') => {
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue(state)
  document.dispatchEvent(new Event('visibilitychange'))
  if (state === 'visible') dispatchEvent(new Event('keydown')) // somebody is there
  return pass(0)
}

it('leaves one about which nothing is known, and takes it down once it was read, although no room changes', async () => {
  await start()
  await pass(900)
  expect(areRead.mock.calls).toEqual([[{roomId: '!lake:x', threadId: '$boat', eventIds: ['$1', '$2']}]])
  expect(shown).toHaveLength(1)
  areRead.mockResolvedValue(true)
  await pass(100)
  expect(shown).toEqual([])
  await pass(60_000) // it could have been shown again just then
  looks = 0
  await pass(60 * 60_000)
  expect([looks, areRead.mock.calls.length], 'nobody asks about what’s gone').toEqual([0, 2])
})

it('takes down what was read also while it isn’t sure about a reaction, whose own notification stays', async () => {
  const shownAbout = (tag: string) => ({tag, data: {roomId: '!lake:x', threadId: null, arrived: '$2', ids: ['$2']}, close: () => { shown = shown.filter(one => one.tag !== tag) }})
  shown = [shownAbout('!lake:x room'), shownAbout('!lake:x reactions $mine')]
  areRead.mockResolvedValue(true)
  await startFollowing({threads: {news: () => news}, notifications: {areRead}, reactionNotifications: {isSettled: () => false}})
  expect(shown.map(({tag}) => tag)).toEqual(['!lake:x reactions $mine'])
})

it('leaves a reminder in the same room, which nobody has seen to yet', async () => {
  const shownAs = (tag: string) => ({tag, data: {roomId: '!lake:x', threadId: null, arrived: '$2', ids: ['$2']}, close: () => { shown = shown.filter(one => one.tag !== tag) }})
  shown = [shownAs('!lake:x'), shownAs('reminder:one')]
  areRead.mockResolvedValue(true)
  await start()
  await see('visible')
  await pass(60_000)
  expect(shown.map(({tag}) => tag)).toEqual(['reminder:one'])
})

it('looks once more after it has taken one down, which could have been shown again just then', async () => {
  const [one] = shown
  areRead.mockResolvedValue(true)
  await start()
  expect(shown).toEqual([])
  shown = [one!]
  await pass(1000)
  expect(shown).toEqual([])
})

it('goes by the last message where one from an earlier version says no more', async () => {
  shown = [{tag: '!lake:x room', data: {roomId: '!lake:x', threadId: null, arrived: '$2'}, close: () => {}}]
  await start()
  expect(areRead).toHaveBeenCalledWith({roomId: '!lake:x', threadId: null, eventIds: ['$2']})
})

it('goes on looking also if there was no word from the server for a while', async () => {
  let isLive = true
  await startFollowing({live: () => isLive, threads: {news: () => news}, notifications: {areRead}})
  isLive = false
  await pass(60_000)
  isLive = true // and nothing tells
  areRead.mockResolvedValue(true)
  await pass(5 * 60_000)
  expect(shown).toEqual([])
})

it('leaves one about a reaction that it may not have heard of yet, while nobody looks', async () => {
  shown = [...shown, {tag: '!lake:x reactions $2', data: {arrived: '$3', ids: ['$3']}, close: () => { shown = shown.slice(0, 1) }}]
  await see('hidden')
  await start()
  await pass(60_000)
  expect(shown).toHaveLength(2)
  await see('visible')
  expect(shown).toHaveLength(1)
})

it('asks less and less often, and anew with each change', async () => {
  const {change} = await start()
  await pass(60 * 60_000)
  const inAnHour = areRead.mock.calls.length
  expect(inAnHour).toBeGreaterThan(10)
  expect(inAnHour).toBeLessThan(25)
  areRead.mockClear()
  await change({inRooms: true})
  await pass(1000)
  expect(areRead).toHaveBeenCalledTimes(2)
})

it('asks nobody while the thread has something new', async () => {
  news = [{threadId: '$boat', eventId: '$2', at: 1, notifying: 2}]
  await start()
  await pass(60_000)
  expect(areRead).not.toHaveBeenCalled()
  expect(shown).toHaveLength(1)
})

it('goes on while nobody looks at achat, also if it couldn’t be asked at first', async () => {
  news = [{threadId: '$boat', eventId: '$2', at: 1, notifying: 2}]
  const {change} = await start()
  await see('hidden')
  news = [] // read on another device
  areRead.mockRejectedValueOnce(new Error('no connection'))
  await change({inRooms: true})
  expect(shown).toHaveLength(1)
  areRead.mockResolvedValue(true)
  await pass(1000)
  expect(shown).toEqual([])
})

it.each(['while it waits', 'while it asks'])('not once achat has ended %s', async when => {
  let answer = () => {}
  if (when === 'while it asks') areRead.mockReturnValue(new Promise(resolve => { answer = () => resolve(false) }))
  const {end} = await start()
  end()
  answer()
  await pass(0)
  areRead.mockClear()
  await pass(60_000)
  expect(areRead).not.toHaveBeenCalled()
})

it('leaves one about a new reaction in the open chat until somebody is there', async () => {
  const close = openPlace({roomId: '!lake:x', threadId: null})
  await start()
  await pass(THERE_MS)
  shown = [{tag: '!lake:x reactions $2', data: {roomId: '!lake:x', arrived: '$3', ids: ['$3']}, close: () => { shown = [] }}]
  const isSettled = () => false // or the list would say that it's seen
  await startFollowing({threads: {news: () => news}, notifications: {areRead}, reactionNotifications: {isSettled}})
  await pass(1000)
  expect(shown).toHaveLength(1)
  dispatchEvent(new Event('keydown'))
  await pass(0)
  expect(shown).toEqual([])
  close()
})

describe('while somebody uses achat, and a notification can be there before achat has heard of what it’s about', () => {
  const justCame = (tag: string, data: object) => ({tag, data: {arrived: '$3', ids: ['$3'], cameAt: Date.now(), ...data}, close: () => { shown = shown.filter(one => one.tag !== tag) }})
  it.each([['a reaction', '!lake:x reactions $2', {roomId: '!lake:x'}], ['an invitation', '!new:x room', {roomId: '!new:x', threadId: null}]])('leaves that of %s until it surely has', async (_, tag, data) => {
    const {change} = await start()
    shown = [justCame(tag, data)]
    dispatchEvent(new Event('keydown'))
    await change({inRooms: true})
    await pass(9000)
    expect(shown).toHaveLength(1)
    dispatchEvent(new Event('keydown'))
    await pass(20_000)
    expect(shown, 'seen elsewhere, or taken back').toEqual([])
  })

  it('leaves that of an invitation until it’s answered, however long achat has known of it', async () => {
    shown = [justCame('!lake:x room', {roomId: '!lake:x', threadId: null})]
    areRead.mockResolvedValue(true) // nobody can read anything there yet
    const isInvited = {...LAKE, invited: true}
    let rooms = [isInvited]
    const {change} = await startFollowing({threads: {news: () => news}, notifications: {areRead}, rooms: () => rooms})
    await pass(60_000)
    expect(shown).toHaveLength(1)
    rooms = [LAKE]
    await change()
    expect(shown).toEqual([])
  })

  it('goes by its list at once for what came before achat had all from the server', async () => {
    shown = [justCame('!lake:x reactions $2', {roomId: '!lake:x'})]
    let isLive = false
    const {change} = await startFollowing({live: () => isLive, threads: {news: () => news}, notifications: {areRead}})
    dispatchEvent(new Event('keydown'))
    await pass(1000)
    expect(shown).toHaveLength(1)
    isLive = true
    await change()
    expect(shown).toEqual([])
  })

  it('doesn’t leave it for longer because the clock was set back', async () => {
    await start()
    shown = [justCame('!lake:x reactions $2', {roomId: '!lake:x'})]
    vi.setSystemTime(Date.now() - 3_600_000)
    dispatchEvent(new Event('keydown'))
    await pass(1000)
    expect(shown).toEqual([])
  })

  const fromWorker = (data: object, ports: object[] = []) => navigator.serviceWorker.dispatchEvent(Object.assign(new Event('message'), {data, ports}))
  it('looks again once one has been shown, because it can have come after that was read', async () => {
    shown = []
    areRead.mockResolvedValue(true)
    const {end} = await start()
    const close = openPlace({roomId: '!lake:x', threadId: null})
    await pass(60_000)
    shown = [justCame('!lake:x room', {roomId: '!lake:x', threadId: null})]
    fromWorker({announced: true})
    await pass(1000)
    expect(shown).toEqual([])
    dispatchEvent(new Event('keydown'))
    await pass(0)
    shown = [justCame('!lake:x reactions $2', {roomId: '!lake:x'})]
    fromWorker({announced: true})
    await pass(1000)
    expect(shown, 'its room is open').toEqual([])
    close()
    end()
    shown = [justCame('!lake:x room', {roomId: '!lake:x', threadId: null})]
    fromWorker({announced: true})
    await pass(60_000)
    expect(shown).toHaveLength(1)
  })

  it('says in which thread a message is, if it can find that out', async () => {
    const of = vi.fn(async (_: string, eventId: string) => ({$room: null, $reply: '$t'})[eventId])
    await startFollowing({threads: {news: () => news, of}, notifications: {areRead}})
    const said: unknown[] = []
    for (const eventId of ['$room', '$reply', '$unknown', 7]) fromWorker({whereIs: {roomId: '!lake:x', eventId}}, [{postMessage: (one: unknown) => said.push(one)}])
    await pass(0)
    expect([said, of.mock.calls.length]).toEqual([[{thread: null}, {thread: '$t'}], 3])
  })

  it('tells the service worker what’s open, whose numbers needn’t be put right', async () => {
    const told: unknown[] = []
    const registration = {...await navigator.serviceWorker.getRegistration(), active: {postMessage: (one: unknown) => told.push(one)}}
    vi.stubGlobal('navigator', {...navigator, serviceWorker: Object.assign(new EventTarget(), {getRegistration: async () => registration, ready: Promise.resolve(registration)})})
    vi.stubGlobal('Notification', {permission: 'granted', prototype: {renotify: false}})
    const close = openPlace({roomId: '!lake:x', threadId: '$boat'})
    await start()
    await pass(1000)
    expect(told).toContainEqual({countAgain: {isSure: true, heardUntil: Date.now() - 1000, reading: [{roomId: '!lake:x', threadId: '$boat'}]}})
    close()
  })

  it('takes down those about reactions in a chat only once that’s in front of them, not while a page lies over it', async () => {
    location.hash = '#/room/!lake%3Ax/about'
    shown = [justCame('!lake:x reactions $2', {roomId: '!lake:x'})]
    await startFollowing({threads: {news: () => news}, notifications: {areRead}, reactionNotifications: {isSettled: () => false}})
    dispatchEvent(new Event('keydown'))
    await pass(1000)
    expect(shown).toHaveLength(1)
    const close = openPlace({roomId: '!lake:x', threadId: null})
    await pass(0)
    expect(shown).toEqual([])
    close()
    location.hash = ''
  })
})

it('leaves one about a reaction that it may not have heard of yet also on a screen where nobody is', async () => {
  const {change} = await start()
  await pass(THERE_MS)
  // Looked at again and again, because of the one in a thread.
  shown = [...shown, {tag: '!lake:x reactions $2', data: {roomId: '!lake:x', arrived: '$3', ids: ['$3']}, close: () => { shown = shown.slice(0, 1) }}]
  await change({inRooms: true})
  await pass(60_000)
  expect(shown).toHaveLength(2)
  dispatchEvent(new Event('keydown'))
  await pass(0)
  expect(shown).toHaveLength(1)
})

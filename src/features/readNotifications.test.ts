// When the app takes down what was read in threads (`followRooms` in messageNotifications.tsx), as it gets to know of that.
import {beforeEach, expect, it, vi} from 'vitest'
import type {ChatApi} from '@/chat/api'
import {pass, pretendBrowser, startFollowing} from './followRooms.testing'

let shown: {tag: string; data: object; close(): void}[]
let areRead: ReturnType<typeof vi.fn<ChatApi['threads']['areRead']>>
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
const start = () => startFollowing({threads: {news: () => news, areRead}})
const see = (state: 'visible' | 'hidden') => {
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue(state)
  document.dispatchEvent(new Event('visibilitychange'))
  return pass(0)
}

it('leaves one about which nothing is known, and takes it down once it was read, although no room changes', async () => {
  await start()
  await pass(9000)
  expect(areRead.mock.calls).toEqual([['!lake:x', ['$1', '$2']]])
  expect(shown).toHaveLength(1)
  areRead.mockResolvedValue(true)
  await pass(1000)
  expect(shown).toEqual([])
  await pass(60_000) // it could have been shown again just then
  looks = 0
  await pass(60 * 60_000)
  expect([looks, areRead.mock.calls.length], 'nobody asks about what’s gone').toEqual([0, 2])
})

it('asks less and less often, and anew with each change', async () => {
  const {change} = await start()
  await pass(60 * 60_000)
  const inAnHour = areRead.mock.calls.length
  expect(inAnHour).toBeGreaterThan(10)
  expect(inAnHour).toBeLessThan(20)
  areRead.mockClear()
  await change({inRooms: true})
  await pass(10_000)
  expect(areRead).toHaveBeenCalledTimes(2)
})

it('asks nobody while the thread has something new', async () => {
  news = [{threadId: '$boat', eventId: '$2', at: 1, notifying: 2}]
  await start()
  await pass(60_000)
  expect(areRead).not.toHaveBeenCalled()
  expect(shown).toHaveLength(1)
})

it('looks again only while somebody looks at achat, and at once when they come back', async () => {
  await start()
  await see('hidden')
  areRead.mockClear()
  await pass(60 * 60_000)
  expect(areRead).not.toHaveBeenCalled()
  areRead.mockResolvedValue(true)
  await see('visible')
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

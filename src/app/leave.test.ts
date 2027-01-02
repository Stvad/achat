import {beforeEach, expect, it, vi} from 'vitest'
import * as beside from './beside'
import {leaveSide, leaveThreadFor, wayBack} from './leave'
import {aroundHref, panelHref, roomHref, THREADS, threadHref} from './route'

const ROOM = '!r:x'
const back = vi.spyOn(history, 'back').mockImplementation(() => {})
/** The address that's open, and the one it was opened from. */
const at = (href: string, before?: string) => history.replaceState(before === undefined ? {} : {before}, '', href)
let now = 0
vi.spyOn(performance, 'now').mockImplementation(() => now)
beforeEach(() => {
  back.mockClear()
  dispatchEvent(new PopStateEvent('popstate')) // or the last one would still be going back
  now += 1000
})

it.each([
  ['a page', panelHref(ROOM, 'list', 'files'), 1],
  ['the conversation', roomHref(ROOM), 0],
  ['that page of another conversation', panelHref('!other:x', 'list'), 0],
  ['that page over a thread', panelHref(ROOM, 'list', undefined, '$t'), 0],
  ['nowhere', undefined, 0],
])('leads from a page to the one it belongs to, opened from %s', (_, before, times) => {
  at(panelHref(ROOM, 'photo', '$1'), before)
  const to = wayBack(ROOM, null, null).fromPanel('list')
  expect(to).toMatchObject({roomId: ROOM, threadId: null, panel: 'list'})
  expect(back).toHaveBeenCalledTimes(times)
  if (!times) expect(location.hash).toBe(panelHref(ROOM, 'list'))
})

it('leads from any other page to the conversation, whatever it was opened from', () => {
  at(panelHref(ROOM, 'list', undefined, '$t'), panelHref(ROOM, 'about', undefined, '$t'))
  expect(wayBack(ROOM, '$t', null).fromPanel()).toMatchObject({threadId: '$t', panel: null})
  expect(location.hash).toBe(threadHref(ROOM, '$t'))
  at(panelHref(ROOM, 'list'), roomHref(ROOM))
  wayBack(ROOM, null, null).fromPanel()
  expect(back).toHaveBeenCalledTimes(1)
})

it('doesn’t close the page that it led back to with the second half of a double tap', () => {
  const list = panelHref(ROOM, 'list')
  at(panelHref(ROOM, 'photo', '$1'))
  wayBack(ROOM, null, null).fromPanel('list')
  now += 300
  expect(wayBack(ROOM, null, null).fromPanel()).toMatchObject({panel: 'list'})
  expect(location.hash).toBe(list)
  now += 300
  wayBack(ROOM, null, null).fromPanel()
  expect(location.hash).toBe(roomHref(ROOM))
})

it('stays at an older place, whichever page over it is closed', () => {
  const over = (href: string) => aroundHref(href, '$old')
  at(over(panelHref(ROOM, 'photo', '$1')), panelHref(ROOM, 'list'))
  wayBack(ROOM, null, '$old').fromPanel('list')
  expect([location.hash, back.mock.calls.length], 'that page was over the newest messages').toEqual([over(panelHref(ROOM, 'list')), 0])
  now += 1000
  wayBack(ROOM, null, '$old').fromPanel()
  expect(location.hash).toBe(over(roomHref(ROOM)))
})

it.each([
  ['a thread, opened from the conversation', threadHref(ROOM, '$t'), roomHref(ROOM), 1],
  ['a thread, opened from the list', threadHref(ROOM, '$t'), panelHref(ROOM, 'list'), 0],
  ['a thread, opened from another', threadHref(ROOM, '$t'), threadHref(ROOM, '$u'), 0],
  ['a thread, opened from another conversation', threadHref(ROOM, '$t'), roomHref('!other:x'), 0],
])('leaves everything beside the conversation at once: %s', (_, href, before, times) => {
  at(href, before)
  leaveSide()
  expect(back).toHaveBeenCalledTimes(times)
  if (!times) expect(location.hash).toBe(roomHref(ROOM))
})

it('stays at an older place when it leaves what’s beside that', () => {
  at(aroundHref(threadHref(ROOM, '$t'), '$old'), roomHref(ROOM))
  leaveSide()
  expect([location.hash, back.mock.calls.length]).toEqual([aroundHref(roomHref(ROOM), '$old'), 0])
})

it.each([
  ['the list', panelHref(ROOM, 'list'), 1],
  ['the conversation', roomHref(ROOM), 0],
  ['the list of another conversation', panelHref('!other:x', 'list'), 0],
  ['the list over an older place', aroundHref(panelHref(ROOM, 'list'), '$old'), 0],
  ['nowhere', undefined, 0],
])('leads from a thread to the list, opened from %s', (_, before, times) => {
  at(threadHref(ROOM, '$t'), before)
  const entries = history.length
  leaveThreadFor('list')
  expect(back).toHaveBeenCalledTimes(times)
  if (!times) expect([location.hash, history.length], 'in place of the thread').toEqual([panelHref(ROOM, 'list'), entries])
})

it('stays at an older place when it leads from a thread to the list', () => {
  at(aroundHref(threadHref(ROOM, '$t'), '$old'), roomHref(ROOM))
  leaveThreadFor('list')
  expect(location.hash).toBe(aroundHref(panelHref(ROOM, 'list'), '$old'))
})

it.each([
  ['the list, if that led to the thread and it covers the conversation', panelHref(ROOM, THREADS), false, 1],
  ['the conversation where the thread is beside that, also if the list led to it', panelHref(ROOM, THREADS), true, 0],
  ['another page that led to it, such as a search', panelHref(ROOM, 'search'), true, 1],
  ['the conversation where that led to it', roomHref(ROOM), true, 1],
  ['the conversation, not to another thread that was open beside it', threadHref(ROOM, '$u'), true, 0],
])('closing a thread leads to %s', (_, before, isBeside, times) => {
  const wide = vi.spyOn(beside, 'hasRoomBeside').mockReturnValue(isBeside)
  at(threadHref(ROOM, '$t'), before)
  wayBack(ROOM, '$t', null).fromThread()
  expect(back).toHaveBeenCalledTimes(times)
  if (!times) expect(location.hash).toBe(roomHref(ROOM))
  wide.mockRestore()
})

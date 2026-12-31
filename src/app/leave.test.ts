import {beforeEach, expect, it, vi} from 'vitest'
import {leaveSide, wayBack} from './leave'
import {aroundHref, panelHref, roomHref, threadHref} from './route'

const ROOM = '!r:x'
const back = vi.spyOn(history, 'back').mockImplementation(() => {})
/** The address that's open, and the one it was opened from. */
const at = (href: string, before?: string) => history.replaceState(before === undefined ? {} : {before}, '', href)
let now = 0
vi.spyOn(performance, 'now').mockImplementation(() => now)
beforeEach(() => {
  back.mockClear()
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
  ['the list, opened from the conversation', panelHref(ROOM, 'list'), roomHref(ROOM), 1],
  ['the list, opened from a page', panelHref(ROOM, 'list'), panelHref(ROOM, 'about'), 0],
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

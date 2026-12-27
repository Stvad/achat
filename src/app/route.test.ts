import {expect, it, vi} from 'vitest'
import {arrivedHref, arrivedIn, followNotificationTaps, goInstead, leadsOn, messageHref, messageIn, panelHref, readRoute, roomHref, routeBefore, screenHref, threadHref} from './route'

it('reads back every link it makes', () => {
  const nothing = {screen: null, roomId: null, threadId: null, panel: null, argument: null}
  expect(readRoute(roomHref('!a/b:x.org'))).toEqual({...nothing, roomId: '!a/b:x.org'})
  expect(readRoute(panelHref('!a/b:x.org', 'people'))).toEqual({...nothing, roomId: '!a/b:x.org', panel: 'people'})
  expect(readRoute(panelHref('!a:x.org', 'photo', '$e/1'))).toEqual({...nothing, roomId: '!a:x.org', panel: 'photo', argument: '$e/1'})
  expect(readRoute(threadHref('!a:x.org', '$t/1'))).toEqual({...nothing, roomId: '!a:x.org', threadId: '$t/1'})
  expect(readRoute(panelHref('!a:x.org', 'photo', '$e/1', '$t/1'))).toEqual({...nothing, roomId: '!a:x.org', threadId: '$t/1', panel: 'photo', argument: '$e/1'})
  expect(readRoute(screenHref('join', '#a/b:x.org'))).toEqual({...nothing, screen: 'join', argument: '#a/b:x.org'})
})

it('goes to the room list for anything else', () => {
  for (const hash of ['', '#/', '#/room/', '#/screen/', '#/room/%E0%A4%A', '#state=s&code=c'])
    expect(readRoute(hash)).toMatchObject({screen: null, roomId: null})
})

it('tells a link to a message from one to where a message arrived', () => {
  const [message, arrived] = [messageHref, arrivedHref].map(href => readRoute(href('!a:x.org', '$e/1')))
  expect([messageIn(message), arrivedIn(message)]).toEqual(['$e/1', null])
  expect([messageIn(arrived), arrivedIn(arrived)]).toEqual([null, '$e/1'])
})

it('knows where going back leads, also from a place that was visited before', () => {
  const shown = (href: string, from: string, how: (href: string) => void) => {
    how(href)
    expect(location.hash).toBe(href)
    expect(routeBefore()).toEqual(readRoute(from))
  }
  // As a browser does it for a link. The test's own keeps the state of the place before.
  const open = (href: string) => {
    history.pushState(null, '', href)
    dispatchEvent(new HashChangeEvent('hashchange'))
  }
  const [room, first, second] = [roomHref('!a:x'), threadHref('!a:x', '$1'), threadHref('!a:x', '$2')]
  open('#/')
  shown(room, '#/', open)
  shown(first, room, open)
  shown(second, first, open)
  shown(first, second, open)
  shown(arrivedHref('!a:x', '$e'), first, open)
  shown(second, first, goInstead)
})

it('goes where a tapped notification says: to a message, into a thread, or to wherever a message arrived', () => {
  const worker = new EventTarget()
  vi.stubGlobal('navigator', {serviceWorker: worker})
  followNotificationTaps()
  const after = (data: object) => {
    worker.dispatchEvent(new MessageEvent('message', {data}))
    return location.hash
  }
  const [openRoom, atMessage, inThread, arrived] = ['!a:x', '$m', '$t', '$e']
  expect(after({openRoom, atMessage, inThread, arrived})).toBe(messageHref(openRoom, atMessage))
  expect(after({openRoom, inThread, arrived})).toBe(threadHref(openRoom, inThread))
  expect(after({openRoom, arrived})).toBe(arrivedHref(openRoom, arrived))
  expect(after({openRoom, inThread: {}})).toBe(roomHref(openRoom))
  vi.unstubAllGlobals()
})

it('knows which addresses lead on by themselves', () => {
  const does = (href: string) => leadsOn(readRoute(href))
  expect([messageHref('!a:x', '$m'), arrivedHref('!a:x', '$m')].map(does)).toEqual([true, true])
  expect([roomHref('!a:x'), panelHref('!a:x', 'about')].map(does)).toEqual([false, false])
})

import {describe, expect, it, vi} from 'vitest'
import {leaveOlderPlace, wayBack} from './leave'
import {aroundHref, arrivedHref, arrivedIn, followNotificationTaps, goInstead, leadsOn, messageHref, messageIn, panelHref, readRoute, roomHref, routeBefore, routeNow, screenHref, threadHref, writeHref, writeIn} from './route'

it('reads back every link it makes', () => {
  const nothing = {screen: null, roomId: null, around: null, threadId: null, panel: null, argument: null}
  expect(readRoute(roomHref('!a/b:x.org'))).toEqual({...nothing, roomId: '!a/b:x.org'})
  expect(readRoute(panelHref('!a/b:x.org', 'people'))).toEqual({...nothing, roomId: '!a/b:x.org', panel: 'people'})
  expect(readRoute(panelHref('!a:x.org', 'photo', '$e/1'))).toEqual({...nothing, roomId: '!a:x.org', panel: 'photo', argument: '$e/1'})
  expect(readRoute(threadHref('!a:x.org', '$t/1'))).toEqual({...nothing, roomId: '!a:x.org', threadId: '$t/1'})
  expect(readRoute(panelHref('!a:x.org', 'photo', '$e/1', '$t/1'))).toEqual({...nothing, roomId: '!a:x.org', threadId: '$t/1', panel: 'photo', argument: '$e/1'})
  expect(readRoute(screenHref('join', '#a/b:x.org'))).toEqual({...nothing, screen: 'join', argument: '#a/b:x.org'})
  const old = aroundHref(panelHref('!a:x.org', 'photo', '$e/1', '$t/1'), '$o/1')
  expect(readRoute(old)).toEqual({...nothing, roomId: '!a:x.org', around: '$o/1', threadId: '$t/1', panel: 'photo', argument: '$e/1'})
  expect(readRoute(aroundHref(old, '$p')).around).toBe('$p')
  expect(aroundHref(old, null)).toBe(panelHref('!a:x.org', 'photo', '$e/1', '$t/1'))
  expect(aroundHref(screenHref('join'), '$o')).toBe(screenHref('join'))
})

it('goes to the room list for anything else', () => {
  for (const hash of ['', '#/', '#/room/', '#/screen/', '#/room/%E0%A4%A', '#state=s&code=c'])
    expect(readRoute(hash)).toMatchObject({screen: null, roomId: null})
})

it('tells a link to a message from one to where a message arrived', () => {
  const [message, arrived] = [messageHref, arrivedHref].map(href => readRoute(href('!a:x.org', '$e/1')))
  expect([messageIn(message), arrivedIn(message)]).toEqual(['$e/1', null])
  expect([messageIn(arrived), arrivedIn(arrived)]).toEqual([null, '$e/1'])
  const answers = [null, '$t/1'].map(threadId => readRoute(writeHref('!a:x.org', '$e/1', threadId)))
  expect(answers.map(route => [messageIn(route), arrivedIn(route), writeIn(route), route.threadId, leadsOn(route)])).toEqual([[null, null, '$e/1', null, true], [null, null, '$e/1', '$t/1', true]])
})

/** As a browser does it for a link. The test's own keeps the state of the place before. */
const open = (href: string) => {
  history.pushState(null, '', href)
  dispatchEvent(new HashChangeEvent('hashchange'))
}

describe('an older place', () => {
  const [room, old] = [roomHref('!a:x'), aroundHref(roomHref('!a:x'), '$o')]
  it('stays under what opens over it, and only there', () => {
    const from = (start: string, href: string) => {
      open(start)
      open(href)
      return location.hash
    }
    const [thread, photo] = [threadHref('!a:x', '$t'), panelHref('!a:x', 'photo', '$e', '$t')]
    expect(from(old, thread)).toBe(aroundHref(thread, '$o'))
    expect(from(aroundHref(thread, '$o'), photo)).toBe(aroundHref(photo, '$o'))
    for (const elsewhere of [room, messageHref('!a:x', '$e'), arrivedHref('!a:x', '$e'), writeHref('!a:x', '$e'), threadHref('!b:x', '$t'), aroundHref(thread, '$p'), '#/']) expect(from(old, elsewhere)).toBe(elsewhere)
    expect(from(room, thread)).toBe(thread)
    open(aroundHref(photo, '$o'))
    goInstead(panelHref('!a:x', 'photo', '$next', '$t'))
    expect(routeNow(), 'as when swiping to the next photo').toMatchObject({around: '$o', argument: '$next'})
    leaveOlderPlace()
    expect(location.hash).toBe(panelHref('!a:x', 'photo', '$next', '$t'))
  })

  it('is known at once, before the browser tells of a new address', () => {
    open(old)
    history.pushState(null, '', threadHref('!a:x', '$t'))
    expect(routeNow()).toMatchObject({around: '$o', threadId: '$t'})
    dispatchEvent(new HashChangeEvent('hashchange'))
    expect(routeNow()).toMatchObject({around: '$o', threadId: '$t'})
  })

  it('is where closing what’s over it leads, and what’s newest is one step back if that was there before', () => {
    const back = vi.spyOn(history, 'back').mockImplementation(() => {})
    const stepsBack = (leave: () => unknown) => {
      back.mockClear()
      leave()
      return back.mock.calls.length
    }
    const way = wayBack('!a:x', '$t', '$o')
    open(room)
    open(old)
    open(threadHref('!a:x', '$t'))
    expect(stepsBack(way.fromThread)).toBe(1)
    open(room)
    open(aroundHref(threadHref('!a:x', '$t'), '$o'))
    expect(stepsBack(way.fromThread)).toBe(0)
    expect(location.hash).toBe(old)
    expect(stepsBack(leaveOlderPlace)).toBe(1)
    open(panelHref('!a:x', 'search'))
    open(old)
    expect(stepsBack(leaveOlderPlace)).toBe(0)
    expect(location.hash).toBe(room)
    back.mockRestore()
  })
})

it('knows where going back leads, also from a place that was visited before', () => {
  const shown = (href: string, from: string, how: (href: string) => void) => {
    how(href)
    expect(location.hash).toBe(href)
    expect(routeBefore()).toEqual(readRoute(from))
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

it('goes where a tapped notification says: to a message, into a thread, or to wherever a message arrived, and to the text box there', () => {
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
  expect(after({openRoom, inThread, arrived, toWrite: true})).toBe(writeHref(openRoom, arrived, inThread))
  expect(after({openRoom, arrived, toWrite: true})).toBe(writeHref(openRoom, arrived))
  expect(after({openRoom, inThread, toWrite: true}), 'without what arrived').toBe(threadHref(openRoom, inThread))
  vi.unstubAllGlobals()
})

it('knows which addresses lead on by themselves', () => {
  const does = (href: string) => leadsOn(readRoute(href))
  expect([messageHref('!a:x', '$m'), arrivedHref('!a:x', '$m')].map(does)).toEqual([true, true])
  expect([roomHref('!a:x'), panelHref('!a:x', 'about')].map(does)).toEqual([false, false])
})

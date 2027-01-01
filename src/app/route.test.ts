import {describe, expect, it, vi} from 'vitest'
import {leaveOlderPlace, wayBack} from './leave'
import {aroundHref, arrivedHref, arrivedIn, followMatrixLinks, goByItself, goWhereTapped, goInstead, leadsOn, messageHref, messageIn, panelHref, readRoute, roomHref, routeBefore, routeNow, screenHref, threadHref, visitNow, writeHref} from './route'

it('reads back every link it makes', () => {
  const nothing = {screen: null, roomId: null, around: null, at: null, threadId: null, isThreadInstead: false, panel: null, argument: null}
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
  const answers = [undefined, null, '$t/1'].map(threadId => readRoute(writeHref('!a:x.org', threadId, '$e/1')))
  expect(answers.map(route => [messageIn(route), arrivedIn(route), route.panel, route.argument, route.threadId, leadsOn(route)]))
    .toEqual([['write', null], ['answer', null], ['write', '$t/1']].map(([panel, threadId]) => [null, null, panel, '$e/1', threadId, true]))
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
    for (const elsewhere of [room, messageHref('!a:x', '$e'), arrivedHref('!a:x', '$e'), writeHref('!a:x', null, '$e'), threadHref('!b:x', '$t'), aroundHref(thread, '$p'), '#/']) expect(from(old, elsewhere)).toBe(elsewhere)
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
  const after = (data: object) => {
    goWhereTapped(data)
    return location.hash
  }
  const [openRoom, atMessage, inThread, arrived] = ['!a:x', '$m', '$t', '$e']
  expect(after({openRoom, atMessage, inThread, arrived})).toBe(messageHref(openRoom, atMessage))
  expect(after({openRoom, inThread, arrived})).toBe(arrivedHref(openRoom, arrived, inThread))
  expect(after({openRoom, inThread})).toBe(threadHref(openRoom, inThread))
  expect(after({openRoom, arrived})).toBe(arrivedHref(openRoom, arrived))
  expect(after({openRoom, inThread: {}})).toBe(roomHref(openRoom))
  // Going back leads neither to an address that only leads on, nor to where someone is already.
  const stepsFor = (data: object) => {
    const before = history.length
    after({openRoom, ...data})
    return history.length - before
  }
  for (const toWrite of [true, false]) {
    open(threadHref(openRoom, inThread))
    expect(stepsFor({inThread, arrived, toWrite}), 'where someone is').toBe(0)
    expect(stepsFor({arrived, toWrite}), 'from one that still leads on').toBe(0)
    open(roomHref(openRoom))
    expect(stepsFor({inThread, arrived, toWrite}), 'elsewhere').toBe(1)
  }
  open(threadHref(openRoom, inThread))
  expect(stepsFor({inThread, atMessage}), 'to a message, from where going back leads here').toBe(1)
  expect(after({openRoom, inThread, arrived, toWrite: true})).toBe(writeHref(openRoom, inThread, arrived))
  expect(after({openRoom, inThread: null, arrived, toWrite: true})).toBe(writeHref(openRoom, null, arrived))
  expect(after({openRoom, arrived, toWrite: true})).toBe(writeHref(openRoom, undefined, arrived))
  expect(after({openRoom, toWrite: true}), 'without what arrived').toBe(roomHref(openRoom))
})

it('knows which addresses lead on by themselves', () => {
  const does = (href: string) => leadsOn(readRoute(href))
  expect([messageHref('!a:x', '$m'), arrivedHref('!a:x', '$m')].map(does)).toEqual([true, true])
  expect([roomHref('!a:x'), panelHref('!a:x', 'about')].map(does)).toEqual([false, false])
})

it('opens a matrix.to link here, except where somebody asks for a new tab, and no other link', () => {
  const link = 'https://matrix.to/#/%23hall%3Ax.org?via=x.org'
  document.body.innerHTML = `<a href="${link}"><b>hall</b></a><a href="https://example.org/#/hall">elsewhere</a>`
  document.body.addEventListener('click', event => event.preventDefault(), {capture: true, once: true}) // somebody has dealt with the first one
  followMatrixLinks()
  /** Whether the browser itself follows the link, or where achat has gone. */
  const click = (selector: string, keys: MouseEventInit = {}) => {
    location.hash = '#/'
    return document.querySelector(selector)!.dispatchEvent(new MouseEvent('click', {bubbles: true, cancelable: true, ...keys})) || location.hash
  }
  expect(click('b')).toBe('#/')
  expect(click('b')).toBe(screenHref('join', link))
  for (const key of ['ctrlKey', 'metaKey', 'shiftKey', 'altKey']) expect(click('b', {[key]: true}), key).toBe(true)
  expect(click('a:last-child')).toBe(true)
  document.body.innerHTML = ''
})

it('counts where somebody went, not where an address leads on or changes by itself', () => {
  const isElsewhere = (go: () => void) => {
    const before = visitNow()
    go()
    return visitNow() !== before
  }
  const [room, thread] = [roomHref('!a:x'), threadHref('!a:x', '$t')]
  /** Without the browser telling of it. */
  const openEarly = (href: string) => history.pushState(null, '', href)
  const tell = () => dispatchEvent(new HashChangeEvent('hashchange'))
  open('#/')
  expect(isElsewhere(() => open(thread)), 'a link').toBe(true)
  expect(isElsewhere(() => goByItself(room)), 'by itself').toBe(false)
  open(thread)
  expect(isElsewhere(() => goInstead(room)), 'the same done by somebody').toBe(true)
  openEarly(messageHref('!a:x', '$m'))
  expect(isElsewhere(tell), 'only told').toBe(false)
  expect(isElsewhere(() => goInstead(room)), 'led on').toBe(false)
  expect(isElsewhere(() => { openEarly('#/'); openEarly(thread); tell() }), 'two at once').toBe(true)
  openEarly(room)
  expect(isElsewhere(() => { openEarly('#/'); tell() }), 'another before the first was told').toBe(true)
  openEarly(thread)
  expect(isElsewhere(() => goByItself(room)), 'by itself right after somebody went').toBe(false)
  expect(isElsewhere(() => { openEarly(thread); goByItself(aroundHref(thread, '$o')) }), 'and that still counts').toBe(true)
})

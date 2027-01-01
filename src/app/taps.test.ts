import {afterEach, expect, it, vi} from 'vitest'
import {isSomebodyThere, THERE_MS} from './attendance'
import {openPlace} from './openPlaces'
import {arrivedHref, readRoute, roomHref, tappedHref, threadHref, writeHref, type Tapped} from './route'
import {followNotificationTaps} from './taps'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  document.body.replaceChildren()
})
/** As RoomView draws it. */
const show = (room: string, thread?: string) => document.body.replaceChildren(Object.assign(document.createElement('div'), {innerHTML: `<div data-room="${room}"${thread ? ` data-thread="${thread}"` : ''}></div>`}))

const start = () => {
  let [frames, visibilityState]: [(() => void)[], string] = [[], 'visible']
  const worker = new EventTarget()
  const request = vi.fn<(...given: unknown[]) => Promise<never>>(() => new Promise(() => {}))
  vi.stubGlobal('navigator', {serviceWorker: worker, locks: {request}})
  vi.stubGlobal('requestAnimationFrame', (frame: () => void) => frames.push(frame))
  vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibilityState as DocumentVisibilityState)
  followNotificationTaps()
  const said: unknown[] = []
  return {
    said, request,
    ask: (data: unknown = {isSeen: true}, ports: unknown[] = [{postMessage: (one: unknown) => said.push(one)}]) => worker.dispatchEvent(Object.assign(new Event('message'), {data, ports})),
    draw: () => { const now = frames; frames = []; now.forEach(frame => frame()) },
    tell: (data: unknown) => worker.dispatchEvent(new MessageEvent('message', {data})),
    become: (to: string) => { visibilityState = to },
  }
}

it('says that it heard at once, and that it’s on the screen only after a frame was drawn', () => {
  const {ask, said, draw} = start()
  ask()
  expect(said).toEqual(['heard'])
  draw()
  expect(said, 'that one is only about to be drawn').toEqual(['heard'])
  draw()
  draw()
  expect(said).toEqual(['heard', 'drawn', 'onWay', 'there'])
})

it('says so later if it draws in the background first', () => {
  const {ask, said, draw, become} = start()
  become('hidden')
  ask()
  for (let i = 0; i < 4; i++) draw()
  expect(said).toEqual(['heard'])
  become('visible')
  draw()
  draw()
  expect(said).toEqual(['heard', 'drawn', 'onWay', 'there'])
})

it('says that nobody is there before it says that it’s on the screen', () => {
  vi.useFakeTimers()
  const {ask, said, draw} = start()
  vi.setSystemTime(Date.now() + THERE_MS)
  ask()
  for (let i = 0; i < 4; i++) draw()
  vi.useRealTimers()
  expect(said).toEqual(['heard', 'nobody', 'drawn', 'onWay', 'there'])
})

it('says which places are open in front of somebody if it’s asked, before it says that it’s on the screen', () => {
  vi.useFakeTimers()
  const {ask, said, draw} = start()
  dispatchEvent(new Event('keydown'))
  const place = {roomId: '!a:x', threadId: null}
  const close = openPlace(place)
  const answer = () => {
    said.length = 0
    ask({isSeen: true, saysOpen: true})
    draw()
    draw()
    return said
  }
  expect(answer()).toEqual(['heard', {open: [place]}, 'drawn', 'onWay', 'there'])
  close()
  expect(answer(), 'such as with only the list there').toEqual(['heard', {open: []}, 'drawn', 'onWay', 'there'])
  vi.setSystemTime(Date.now() + THERE_MS)
  expect(answer()).toEqual(['heard', 'nobody', 'drawn', 'onWay', 'there'])
  vi.useRealTimers()
})

it('lets the service worker know that it can say so, and leaves other messages alone', () => {
  const {ask, said, request} = start()
  expect(request).toHaveBeenCalledWith('achat-tells-if-seen', {mode: 'shared'}, expect.any(Function))
  ask({openRoom: '!a:x'})
  ask(null)
  ask({isSeen: true}, [])
  expect(said).toEqual([])
})

const to = {openRoom: '!a:x', arrived: '$e'}
const roomNow = () => readRoute(location.hash).roomId
it('says that it’s there once it shows that conversation, and not when only its address does', () => {
  const {tell, ask, said, draw} = start()
  tell(to)
  ask({isSeen: true, mayGo: true, to})
  for (let i = 0; i < 6; i++) draw()
  expect(said).toEqual(['heard', 'drawn', 'onWay'])
  show('!a:x')
  draw()
  draw()
  expect(said).toEqual(['heard', 'drawn', 'onWay', 'there'])
})

it('goes there if it’s somewhere else, but only the window that the tap was for', () => {
  for (const mayGo of [true, false]) {
    const {ask, said, draw} = start()
    location.hash = roomHref('!b:x')
    ask({isSeen: true, mayGo, to})
    draw()
    expect(roomNow(), 'not before it’s on the screen').toBe('!b:x')
    draw()
    expect([roomNow(), said]).toEqual([mayGo ? '!a:x' : '!b:x', ['heard', 'drawn', 'elsewhere', ...(mayGo ? ['onWay'] : [])]])
  }
})

const ROOM = roomHref('!a:x')
const THREAD = threadHref('!a:x', '$t')
/** As RoomView does, a moment after it's there. */
const leadOn = (href: string) => {
  location.hash = href
  show('!a:x')
}
it.each<[string, string, Tapped]>([
  ['the room, and “Reply” in it', ROOM, {arrived: '$e', toWrite: true, inThread: null}],
  ['the room, and a reminder', ROOM, {atMessage: '$m'}],
  ['a thread of that room, and “Reply” in the room', THREAD, {arrived: '$e', toWrite: true, inThread: null}],
])('follows a tap that it only hears of in the question, when it already shows %s', (_, from, where) => {
  const {ask, said, draw} = start()
  const tapped = {openRoom: '!a:x', ...where, at: Date.now()}
  leadOn(from)
  ask({isSeen: true, mayGo: false, to: tapped})
  draw()
  draw()
  expect([location.hash, said], 'another window has it').toEqual([from, ['heard', 'drawn', 'onWay', 'there']])
  ask({isSeen: true, mayGo: true, to: tapped})
  said.length = 0
  draw()
  draw()
  expect([location.hash, said]).toEqual([tappedHref(tapped), ['drawn', 'elsewhere', 'onWay', 'there']])
})

it('follows a tap once, in whatever order it hears of it, and the next one of the same message again', () => {
  const {tell, ask, said, draw} = start()
  const at = Date.now()
  const reply = {openRoom: '!a:x', arrived: '$e', toWrite: true, inThread: null, at}
  const question = {isSeen: true, mayGo: true, to: reply}
  for (const isFirst of [true, false]) {
    reply.at++
    leadOn(roomHref('!b:x'))
    if (isFirst) tell(reply)
    ask(question)
    draw()
    draw()
    expect(location.hash).toBe(tappedHref(reply))
    leadOn(ROOM) // by now somebody may be writing there
    said.length = 0
    if (isFirst) ask(question)
    else tell(reply)
    draw()
    draw()
    expect(location.hash).toBe(ROOM)
    expect(said).not.toContain('elsewhere')
  }
})

it('doesn’t go a second time in a window that the tap opened, but does in one that only loaded anew in the same room', () => {
  const at = Date.now() - 5
  const opened = writeHref('!a:x', undefined, '$e')
  const reply = {openRoom: '!a:x', arrived: '$e', toWrite: true, at, address: `/${opened}`}
  const goesAgain = (beganWith: string, to = reply) => {
    location.hash = beganWith
    const {ask, draw} = start()
    leadOn(ROOM)
    ask({isSeen: true, mayGo: true, to})
    draw()
    draw()
    return location.hash === opened
  }
  expect(goesAgain(opened)).toBe(false)
  expect(goesAgain(ROOM)).toBe(true)
  expect(goesAgain(opened, {...reply, at: Date.now() + 1000}), 'tapped again, once it was there').toBe(true)
})

it('goes back to what a window was opened with, if that’s tapped again after something else', () => {
  const at = Date.now() - 5
  const [first, other] = ['$e', '$f'].map(arrived => ({openRoom: '!a:x', arrived, address: `/${arrivedHref('!a:x', arrived)}`}))
  location.hash = arrivedHref('!a:x', '$e')
  const {tell} = start()
  tell({...other, at})
  tell({...first, at: at + 1})
  expect(location.hash).toBe(arrivedHref('!a:x', '$e'))
})

it('goes only where the last of several taps leads', () => {
  const {tell, ask, draw} = start()
  ask({isSeen: true, mayGo: true, to})
  tell({openRoom: '!c:x'})
  draw()
  draw()
  expect(roomNow()).toBe('!c:x')
  const steps = history.length
  ask({isSeen: true, mayGo: true, to})
  ask({isSeen: true, mayGo: true, to: {openRoom: '!d:x'}})
  draw()
  draw()
  expect([roomNow(), history.length - steps], 'also when it only hears the question').toEqual(['!d:x', 1])
})

it('tells a thread from its room', () => {
  const {ask, said, draw} = start()
  location.hash = threadHref('!a:x', '$t')
  show('!a:x')
  ask({isSeen: true, to: {openRoom: '!a:x', inThread: '$t'}})
  for (let i = 0; i < 4; i++) draw()
  expect(said).toEqual(['heard', 'drawn', 'onWay'])
  show('!a:x', '$t')
  draw()
  draw()
  expect(said.at(-1)).toBe('there')
})

it('goes nowhere when it comes to the screen long after the tap, because somebody opened achat by hand', () => {
  const {ask, said, draw} = start()
  vi.useFakeTimers({toFake: ['Date']})
  location.hash = roomHref('!b:x')
  ask({isSeen: true, mayGo: true, to})
  vi.setSystemTime(Date.now() + 3_600_000)
  draw()
  draw()
  vi.useRealTimers()
  expect([roomNow(), said]).toEqual(['!b:x', ['heard']])
})

it('goes nowhere when it wakes up long after the tap, and hears of that only then', () => {
  const {tell, ask, said, draw} = start()
  location.hash = roomHref('!b:x')
  const at = Date.now() - 3_600_000
  tell({...to, at})
  ask({isSeen: true, mayGo: true, to, at})
  draw()
  draw()
  expect([roomNow(), said]).toEqual(['!b:x', []])
  tell({...to, at: Date.now() - 5000})
  expect(roomNow(), 'soon after').toBe('!a:x')
})

it('stops looking after a while', () => {
  const {ask, said, draw} = start()
  location.hash = roomHref('!b:x')
  ask({isSeen: true, to})
  draw()
  draw()
  vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 60_000)
  draw()
  draw()
  location.hash = roomHref('!a:x')
  show('!a:x')
  draw()
  draw()
  expect(said).toEqual(['heard', 'drawn', 'elsewhere'])
})

it.each([['the window that the tap was for', {isSeen: true, mayGo: true, to}, true], ['one that only hears where to go', to, true], ['one that’s only asked', {isSeen: true, to}, false]])('has somebody there in %s, once it has drawn', (_, data, isThere) => {
  vi.useFakeTimers({toFake: ['Date']})
  const {ask, draw} = start()
  vi.setSystemTime(Date.now() + THERE_MS)
  ask(data)
  expect(isSomebodyThere()).toBe(false)
  draw()
  draw()
  expect(isSomebodyThere()).toBe(isThere)
  vi.useRealTimers()
})

it('doesn’t say that nobody is there while somebody who just came sees nothing yet', () => {
  const {ask, said, draw, become} = start()
  for (const state of ['hidden', 'visible']) {
    become(state)
    document.dispatchEvent(new Event('visibilitychange'))
  }
  ask()
  draw()
  draw()
  expect(said).toEqual(['heard', 'drawn', 'onWay', 'there'])
})

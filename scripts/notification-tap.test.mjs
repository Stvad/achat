// @vitest-environment node
// What a tap on a notification does when the browser doesn't do what it was asked (public/sw/tap.js).
import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {tapDevice} from './tapDevice.mjs'

beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

const ADDRESS = '/#/room/!a%3Ax'

it('brings up the window that’s there, tells it where to go, and opens no second one', async () => {
  const {tap, isUp, opened, told} = tapDevice({windows: [{}]})
  expect(await tap()).toBe(true)
  expect(isUp()).toBe(true)
  expect(told).toEqual([{window: 0, message: expect.objectContaining({openRoom: '!a:x'})}])
  expect(opened).toEqual([])
})

it.each(['lies', 'pretends', 'hangs', 'gone'])('keeps the notification when the window that’s there doesn’t come up, and opens a new one with the next tap: focus %s', async focus => {
  const {tap, isUp, opened} = tapDevice({windows: [{focus}]})
  expect(await tap(), 'a tap allows only one call, so there is nothing left to try').toBe(false)
  expect(isUp()).toBe(false)
  expect(await tap()).toBe(true)
  expect(isUp()).toBe(true)
  expect(opened).toEqual([ADDRESS])
})

it.each(['lies', 'hangs', 'gone'])('opens a new one with the same tap where the browser allows that: focus %s', async focus => {
  const {tap, isUp, opened} = tapDevice({windows: [{focus}], isStrict: false})
  expect(await tap()).toBe(true)
  expect(isUp()).toBe(true)
  expect(opened).toEqual([ADDRESS])
})

it.each([['answers', [{visible: 0, heard: 0}]], ['sleeps', [{visible: 0}]]])('notes that the page drew nothing, though the browser calls it visible: it %s', async (page, pages) => {
  const phone = tapDevice({windows: [{focus: 'pretends', page}]})
  expect(await phone.tap()).toBe(false)
  expect(phone.notes()).toEqual([expect.objectContaining({up: false, pages})])
})

it('opens one with the next tap also when the window still counts as visible, for as long as it’s known not to come up', async () => {
  const phone = tapDevice({windows: [{focus: 'pretends', page: 'sleeps'}], opens: 'reuses'})
  await phone.tap()
  for (const times of [1, 2]) {
    expect(await phone.tap()).toBe(true)
    expect([phone.isUp(), phone.focused.length, phone.opened.length]).toEqual([true, 1, times])
    phone.there[0].pretends = true // in the background again
  }
})

it('has the page go to the conversation if that hasn’t heard where the tap leads, and notes it', async () => {
  const phone = tapDevice({windows: [{room: '!b:x', loses: 1}]})
  expect(await phone.tap()).toBe(true)
  expect([phone.there[0].room, phone.opened]).toEqual(['!a:x', []])
  const [{up, pages}] = phone.notes()
  expect([up, pages]).toEqual([true, [{heard: 0, visible: 100, drawn: 100, elsewhere: 100, onWay: 100, there: 100}]])
  expect(JSON.stringify(phone.notes()), 'not which').not.toMatch(/!a|!b/)
})

it('keeps the notification while achat is on the screen in another conversation, and doesn’t blame the window', async () => {
  const phone = tapDevice({windows: [{room: '!b:x', stays: true}]})
  expect(await phone.tap()).toBe(false)
  expect(phone.notes()[0]).toMatchObject({up: true, pages: [{drawn: 100, elsewhere: 100}]})
  Object.assign(phone.there[0], {stays: false, visibilityState: 'hidden'})
  expect(await phone.tap()).toBe(true)
  expect([phone.opened, phone.focused]).toEqual([[], [0, 0]])
})

it('doesn’t hold up the next tap for the conversation of the one before', async () => {
  const phone = tapDevice({windows: [{room: '!b:x', stays: true}]})
  await phone.tap({wait: 300})
  phone.there[0].stays = false
  expect(await phone.tap({data: {roomId: '!c:x'}, wait: 300})).toBe(true)
  expect(phone.there[0].room).toBe('!c:x')
})

it('leaves a window alone that somebody has beside the one that the tap is for', async () => {
  const phone = tapDevice({windows: [{room: '!b:x', visibilityState: 'visible'}, {room: '!c:x'}]})
  await phone.tap()
  Object.assign(phone.there[1], {visibilityState: 'visible'})
  await phone.tap({data: {roomId: '!d:x'}})
  expect(phone.there.map(({room}) => room)).toEqual(['!d:x', '!c:x'])
})

it('doesn’t take another window, which is on the screen beside it, for the one that didn’t come up', async () => {
  const phone = tapDevice({windows: [{visibilityState: 'visible', pretends: true, focus: 'lies'}, {room: '!b:x', visibilityState: 'visible'}]})
  expect(await phone.tap()).toBe(false)
  expect(await phone.tap(), 'the next one goes to the one that draws').toBe(true)
  expect(phone.there[1].room).toBe('!a:x')
})

it('ends where the last of several taps leads, also in a window that the last one opened', async () => {
  const phone = tapDevice({windows: [{focus: 'pretends'}], takes: 0, looks: 50})
  await phone.tap({wait: 50})
  expect(await phone.tap({data: {roomId: '!c:x'}})).toBe(true)
  expect(phone.there.find(({visibilityState}) => visibilityState === 'visible').room).toBe('!c:x')
})

it('clears the notification of a chat that achat can’t show, a little later', async () => {
  const phone = tapDevice({windows: [{isLeft: true}]})
  expect(await phone.tap({wait: 5000})).toBe(false)
  expect(await phone.tap()).toBe(true)
})

it('leads only one window there while it’s known that one doesn’t come up', async () => {
  const phone = tapDevice({windows: [{focus: 'lies', room: '!b:x'}, {room: '!c:x'}]})
  await phone.tap()
  Object.assign(phone.there[0], {room: '!b:x', visibilityState: 'visible'})
  phone.there[1].visibilityState = 'visible'
  await phone.tap({data: {roomId: '!d:x'}})
  expect(phone.there.map(({room}) => room)).toEqual(['!d:x', '!c:x'])
})

it('has a page that took the place of the one it told go there, too', async () => {
  const phone = tapDevice({windows: [{room: '!b:x'}], takes: 1000})
  setTimeout(() => phone.reload(0, '!b:x'), 300)
  expect(await phone.tap()).toBe(true)
  expect(phone.there[0].room).toBe('!a:x')
})

it('waits for a page that was asleep and takes a moment', async () => {
  const phone = tapDevice({windows: [{page: 'sleeps'}], takes: 1000})
  expect(await phone.tap()).toBe(true)
  expect([phone.opened, phone.notes()[0].pages]).toEqual([[], [{visible: 1000, heard: 1300, drawn: 1300, onWay: 1300, there: 1300}]])
})

it('goes by what the browser says where the page is an older one, or a new one that’s still starting', async () => {
  const old = tapDevice({windows: [{page: 'old'}]})
  expect(await old.tap()).toBe(true)
  expect(old.notes()[0].pages).toEqual([{visible: expect.any(Number), mayBeOld: true}])
  const starts = tapDevice({windows: [{visibilityState: 'visible', readyAt: Date.now() + 5000}]})
  expect(await starts.tap({wait: 1500})).toBe(true)
  expect(starts.opened).toEqual([])
})

it('believes a page that has heard the question, also when another window has an older one', async () => {
  for (const page of ['answers', 'sleeps']) expect(await tapDevice({windows: [{focus: 'pretends', page}, {page: 'old'}]}).tap(), page).toBe(false)
})

it('goes by what the browser says where that doesn’t tell which pages know the question', async () => {
  expect(await tapDevice({windows: [{page: 'old'}], locksHang: true}).tap()).toBe(true)
})

it('isn’t misled by a window that only counts as visible while a new one opens', async () => {
  const phone = tapDevice({windows: [{focus: 'pretends'}], takes: 3000})
  await phone.tap()
  await phone.tap({wait: 600 + 2500})
  expect(phone.notes()[1].up).toBe(null)
  await vi.advanceTimersByTimeAsync(20_000)
  expect(phone.notes()[1].up).toBe(true)
})

it.each([true, false])('opens no second window while the one that’s there only takes its time to draw: one call for a tap %s', async isStrict => {
  const phone = tapDevice({windows: [{page: 'sleeps', wakes: 2500}], isStrict})
  expect(await phone.tap()).toBe(true)
  phone.there[0].visibilityState = 'hidden'
  phone.there[0].page = 'answers'
  expect(await phone.tap(), 'and forgets that it was late').toBe(true)
  expect([phone.opened, phone.focused]).toEqual([[], [0, 0]])
})

it('begins at ten minutes again after a window that only counted as visible did come up', async () => {
  const phone = tapDevice({windows: [{focus: 'pretends'}]})
  await phone.tap()
  await vi.advanceTimersByTimeAsync(11 * MINUTE)
  phone.there[0].focus = 'works'
  expect(await phone.tap()).toBe(true)
  phone.there[0].visibilityState = 'hidden'
  phone.there[0].focus = 'lies'
  await phone.tap()
  await vi.advanceTimersByTimeAsync(11 * MINUTE)
  await phone.tap()
  expect(phone.opened).toEqual([])
})

it('opens one when somebody taps again before it’s clear that the window doesn’t come up', async () => {
  const {tap, isUp, opened} = tapDevice({windows: [{focus: 'lies'}]})
  await tap({wait: 300})
  expect(await tap()).toBe(true)
  expect(isUp()).toBe(true)
  expect(opened).toEqual([ADDRESS])
})

it.each([[50, 100], [50, 400], [250, 400], [100, 1500]])('doesn’t open one when somebody taps twice and the window does come up: %i ms apart, up after %i ms', async (wait, takes) => {
  const {tap, there, opened, told} = tapDevice({windows: [{}], takes})
  await tap({wait})
  expect(await tap({data: {roomId: '!b:x'}})).toBe(true)
  expect(told.map(({message}) => message.openRoom), 'the second can be about another conversation').toEqual(['!a:x', '!b:x'])
  there[0].visibilityState = 'hidden'
  expect(await tap()).toBe(true)
  expect(opened).toEqual([])
})

it.each([[500, 2000], [1000, 2500], [1900, 2500]])('opens no more than one when somebody taps twice and the window is slow: %i ms apart, up after %i ms', async (wait, takes) => {
  const {tap, opened} = tapDevice({windows: [{}], takes})
  await tap({wait})
  expect(await tap()).toBe(true)
  expect(await tap()).toBe(true)
  expect(opened.length).toBeLessThanOrEqual(1)
})

it.each([[{takes: 3000}, 100], [{takes: 3000}, 1500], [{takes: 3000, opens: 'silently'}, 100], [{takes: 400, windows: [{focus: 'lies'}], isStrict: false}, 100]])('opens one window when somebody taps again while it’s on its way: %j, %i ms apart', async (browser, wait) => {
  const {tap, opened, told, notes} = tapDevice(browser)
  await tap({wait})
  expect(await tap({data: {roomId: '!b:x'}})).toBe(true)
  expect(opened).toHaveLength(1)
  expect(notes().every(({up}) => up), 'the first did it').toBe(true)
  expect(told.at(-1), 'the second can be about another conversation').toEqual({window: opened.length + (browser.windows?.length ?? 0) - 1, message: expect.objectContaining({openRoom: '!b:x'})})
})

it('opens one right away when it’s clear that the tap before did nothing', async () => {
  const {tap, isUp} = tapDevice({windows: [{focus: 'lies'}]})
  await tap({wait: 2500})
  await tap({wait: 300})
  expect(isUp()).toBe(true)
})

it('goes on with the window that the tap before opened, however long that took', async () => {
  const {tap, opened, focused} = tapDevice({takes: 3000, looks: 50})
  await tap({wait: 100})
  expect(await tap()).toBe(true)
  expect([opened.length, focused.length]).toEqual([1, 1])
})

it('doesn’t wait forever for a window that another tap opened', async () => {
  const {tap, opened} = tapDevice({opens: 'hangs'})
  await tap({wait: 100})
  await tap({wait: 5000})
  expect(opened).toHaveLength(2)
})

it.each([[1000, 250, 300], [1200, 400, 100]])('opens none while achat is on the screen, however slowly the browser says so: up after %i ms, looking takes %i ms, %i ms apart', async (takes, looks, wait) => {
  const {tap, isUp, opened} = tapDevice({windows: [{}], isStrict: false, takes, looks})
  await tap({wait})
  await tap()
  expect(isUp()).toBe(true)
  const before = opened.length
  expect(await tap()).toBe(true)
  expect(opened.length - before).toBe(0)
  expect(before).toBeLessThan(takes === 1000 ? 1 : 2)
})

it('remembers that it doesn’t work here, also once the service worker was ended, until the browser is another one', async () => {
  const windows = [{focus: 'lies'}]
  const {tap, kept} = tapDevice({windows})
  await tap()
  const after = tapDevice({windows, kept})
  await after.tap()
  expect([after.focused, after.opened]).toEqual([[], [ADDRESS]])
  const updated = tapDevice({windows: [{}], kept, agent: 'Browser/2'})
  await updated.tap()
  expect([updated.focused, updated.opened]).toEqual([[0], []])
})

const MINUTE = 60_000
/** Taps every so often, each time after achat went to the background and the new window took the place of nothing. Which of them did nothing. */
const tapsOver = async ({tap, there}, every, times) => {
  const missed = []
  for (let i = 0; i < times; i++) {
    if (!(await tap())) missed.push(i)
    there.splice(1)
    there[0].visibilityState = 'hidden'
    await vi.advanceTimersByTimeAsync(every)
  }
  return missed
}

it('doesn’t take what a later tap did for its own doing, also where a new window is the one that was there', async () => {
  const phone = tapDevice({windows: [{focus: 'lies'}], opens: 'reuses'})
  await phone.tap({wait: 3000})
  expect(await phone.tap()).toBe(true)
  await vi.advanceTimersByTimeAsync(20_000)
  expect(phone.notes().map(({up}) => up)).toEqual([false, true])
  phone.there[0].visibilityState = 'hidden'
  await phone.tap()
  expect([phone.focused.length, phone.opened.length], 'it still knows that the window didn’t come up').toEqual([1, 2])
})

it('doesn’t take it for its own doing when somebody opens achat by hand after a tap that did nothing', async () => {
  const {tap, there, notes, opened} = tapDevice({windows: [{focus: 'lies'}]})
  await tap({wait: 5000})
  there[0].visibilityState = 'visible'
  await vi.advanceTimersByTimeAsync(20_000)
  expect(notes()).toEqual([expect.objectContaining({up: false})])
  there[0].visibilityState = 'hidden'
  expect(await tap()).toBe(true)
  expect(opened).toEqual([ADDRESS])
})

it.each([
  [[0, 500], 3000], [[0, 500], 6000], [[0, 500, 4600], 3000], [[0, 500, 4600], 6000],
])('still knows that the window doesn’t come up after taps at %j ms, when opening takes %i ms', async (times, takes) => {
  for (const opens of ['works', 'silently', 'reuses']) {
    const phone = tapDevice({windows: [{focus: 'lies'}], opens, takes})
    for (const [i, at] of times.entries()) await phone.tap({wait: (times[i + 1] ?? at + 20_000) - at})
    phone.there.forEach(one => { one.visibilityState = 'hidden' })
    const before = phone.focused.length
    expect(await phone.tap(), opens).toBe(true)
    expect(phone.focused.length, opens).toBe(before)
  }
})

it('opens one window when the browser says that it’s there before it’s on the screen', async () => {
  const {tap, opened} = tapDevice({opens: 'early', takes: 800})
  await tap({wait: 300})
  await tap()
  expect(opened).toHaveLength(1)
})

it('doesn’t think that the window works when it came up by opening one', async () => {
  const {tap, there, focused, opened} = tapDevice({windows: [{focus: 'lies'}], opens: 'reuses', isStrict: false})
  expect(await tap()).toBe(true)
  there[0].visibilityState = 'hidden'
  expect(await tap()).toBe(true)
  expect([focused.length, opened.length]).toEqual([1, 2])
})

it('goes back to the window that’s there after a while, and forgets that it failed once', async () => {
  const phone = tapDevice({windows: [{focus: 'lies'}]})
  await tapsOver(phone, MINUTE, 2)
  expect(phone.opened).toHaveLength(1)
  phone.there[0].focus = 'works'
  await vi.advanceTimersByTimeAsync(10 * MINUTE)
  await tapsOver(phone, MINUTE, 5)
  expect(phone.opened, 'none since').toHaveLength(1)
  phone.there[0].focus = 'lies'
  await tapsOver(phone, MINUTE, 2)
  phone.there[0].focus = 'works'
  await vi.advanceTimersByTimeAsync(10 * MINUTE)
  await tapsOver(phone, MINUTE, 1)
  expect(phone.opened, 'as after the first time').toHaveLength(2)
})

it('tries it ever more rarely where it never works', async () => {
  const missed = await tapsOver(tapDevice({windows: [{focus: 'lies'}]}), 60 * MINUTE, 30 * 24)
  expect(missed.length).toBeLessThanOrEqual(5)
})

it('has forgotten it also once the service worker was ended', async () => {
  const phone = tapDevice({windows: [{focus: 'lies'}]})
  await phone.tap()
  phone.there[0].focus = 'works'
  await vi.advanceTimersByTimeAsync(10 * MINUTE)
  await phone.tap()
  const later = tapDevice({windows: [{focus: 'lies'}], kept: phone.kept})
  await later.tap()
  later.there[0].focus = 'works'
  await vi.advanceTimersByTimeAsync(10 * MINUTE)
  expect(await later.tap()).toBe(true)
  expect(later.opened, 'the wait begins at ten minutes again').toEqual([])
})

it('begins anew with another version of the browser', async () => {
  const windows = [{focus: 'lies'}]
  const old = tapDevice({windows})
  await tapsOver(old, 60 * MINUTE, 24)
  const updated = tapDevice({windows, kept: old.kept, agent: 'Browser/2'})
  await updated.tap()
  updated.there[0].focus = 'works'
  await vi.advanceTimersByTimeAsync(10 * MINUTE)
  expect(await updated.tap()).toBe(true)
  expect(updated.opened).toEqual([])
})

it('keeps nothing once somebody has signed out', async () => {
  const {tap, kept} = tapDevice({windows: [{focus: 'lies'}], kept: new Map()})
  await tap()
  expect(await tap()).toBe(true)
  expect([...kept]).toEqual([])
})

it('tries the window again if opening a new one did nothing either', async () => {
  const {tap, there, focused} = tapDevice({windows: [{focus: 'lies'}], opens: 'fails'})
  expect(await tap()).toBe(false)
  expect(await tap()).toBe(false)
  there[0].focus = 'works'
  expect(await tap()).toBe(true)
  expect(focused).toEqual([0, 0])
})

it.each(['fails', 'hangs'])('keeps the notification when no window opens: %s', async opens => {
  const {tap} = tapDevice({opens})
  expect(await tap()).toBe(false)
})

it('goes by what’s on the screen, because Chrome never says that an installed app was opened', async () => {
  const {tap} = tapDevice({opens: 'silently'})
  expect(await tap()).toBe(true)
})

it('takes the window that’s on the screen before the others, and none that isn’t achat', async () => {
  const several = tapDevice({windows: [{focus: 'lies'}, {url: 'https://achat.example/merge/', visibilityState: 'visible'}, {frameType: 'nested', visibilityState: 'visible'}, {}]})
  several.there[3].visibilityState = 'visible'
  await several.tap()
  expect(several.focused).toEqual([3])
  const other = tapDevice({windows: [{url: 'https://achat.example/merge/', visibilityState: 'visible'}]})
  await other.tap()
  expect([other.focused, other.opened, other.told]).toEqual([[], [ADDRESS], []])
})

it('stays with the window that’s on the screen, also after one didn’t come up', async () => {
  const {tap, there, opened} = tapDevice({windows: [{focus: 'lies'}]})
  await tap()
  Object.assign(there[0], {visibilityState: 'visible', focus: 'works'})
  await tap()
  expect(opened).toEqual([])
})

it('still uses the window later if it was on the screen before', async () => {
  const {tap, there, opened} = tapDevice({windows: [{visibilityState: 'visible'}]})
  await tap()
  there[0].visibilityState = 'hidden'
  await tap()
  expect(opened).toEqual([])
})

it.each([[3000], [Infinity]])('opens one in time when the browser is slow to say which there are: %i ms', async looks => {
  const {tap, opened} = tapDevice({windows: [{}], looks})
  await tap({wait: 1500})
  expect(opened).toEqual([ADDRESS])
})

it('notes what a tap led to, without saying which conversation it was about', async () => {
  const {tap, notes, kept} = tapDevice({windows: [{focus: 'lies'}]})
  await tap()
  await tap()
  expect(notes()).toEqual([
    {at: expect.any(Number), agent: 'Browser/1', windows: [{visible: false, focused: false, frozen: false}], looked: expect.any(Number), tried: [{did: 'focus', ended: 'done', ms: expect.any(Number)}, {did: 'open', ended: 'InvalidAccessError', ms: expect.any(Number)}], up: false, ms: expect.any(Number), pages: [{heard: 0}]},
    {at: expect.any(Number), agent: 'Browser/1', windows: [{visible: false, focused: false, frozen: false}], looked: expect.any(Number), tried: [{did: 'open', ended: 'done', ms: expect.any(Number)}], up: true, ms: expect.any(Number), pages: [{heard: 0}, {visible: expect.any(Number), mayBeOld: true}]},
  ])
  expect([...kept.values()].join()).not.toMatch(/!a/)
})

it('has noted a tap before it’s over, in case the service worker is ended, and keeps the newest twenty', async () => {
  const {tap, notes} = tapDevice({opens: 'hangs'})
  await tap({wait: 500})
  expect(notes()).toEqual([expect.objectContaining({tried: [{did: 'open'}], up: null})])
  await vi.advanceTimersByTimeAsync(20_000)
  for (let i = 0; i < 25; i++) await tap()
  expect(notes()).toHaveLength(20)
})

it('works where nothing can be kept', async () => {
  const kept = {has: () => { throw new Error('no storage') }, set: () => { throw new Error('no storage') }, get: () => undefined}
  expect(await tapDevice({windows: [{}], kept}).tap()).toBe(true)
  expect(await tapDevice({windows: [{}], opensCache: false}).tap()).toBe(true)
})

it('opens one with the next tap also where nothing can be kept', async () => {
  const {tap, opened} = tapDevice({windows: [{focus: 'lies'}], opensCache: false})
  await tap()
  await tap()
  expect(opened).toEqual([ADDRESS])
})

it('clears the notification also when what’s kept hangs, for this tap and the next', async () => {
  const {tap, isUp, there} = tapDevice({windows: [{}], hangs: true})
  expect(await tap({wait: 1000})).toBe(true)
  there[0].visibilityState = 'hidden'
  expect(await tap()).toBe(true)
  expect(isUp()).toBe(true)
})

it('sees that achat came up when the browser takes its time to say so', async () => {
  const {tap, opened} = tapDevice({windows: [{}], looks: 250})
  expect(await tap()).toBe(true)
  expect(opened).toEqual([])
})

it.each([[0], [590]])('is in time for Safari, where a tap allows something for 2 seconds: looking takes %i ms', async looks => {
  const {tap, opened} = tapDevice({windows: [{focus: 'lies'}], isStrict: false, looks})
  await tap()
  expect(opened).toEqual([ADDRESS])
})

it('waits long enough for a new window on a slow phone', async () => {
  expect(await tapDevice({takes: 8000}).tap()).toBe(true)
})

it('comes to an end when the browser stops saying which windows there are', async () => {
  const {tap, slowDown, notes} = tapDevice({windows: [{focus: 'lies'}]})
  await tap({wait: 300})
  slowDown(Infinity)
  await vi.advanceTimersByTimeAsync(20_000)
  expect(notes()).toEqual([expect.objectContaining({up: false})])
})

it('still knows that a window doesn’t come up after something else brought achat to the screen', async () => {
  const opensNext = async ({tap, there, focused}) => {
    there.splice(1) // the new one was closed
    there[0].visibilityState = 'hidden'
    const before = focused.length
    await tap()
    expect(focused).toHaveLength(before)
  }
  const fellBack = tapDevice({windows: [{focus: 'lies'}], isStrict: false})
  await fellBack.tap()
  await opensNext(fellBack)

  const wasThere = tapDevice({windows: [{focus: 'lies'}]})
  await wasThere.tap()
  wasThere.there[0].visibilityState = 'visible'
  await wasThere.tap()
  await opensNext(wasThere)
})

it.each([[3000, true], [1500, false]])('takes a window that comes up slowly for one that works: after %i ms, strict %s', async (takes, isStrict) => {
  const {tap, there, opened, focused} = tapDevice({windows: [{}], takes, isStrict})
  expect(await tap()).toBe(true)
  there[0].visibilityState = 'hidden'
  expect(await tap()).toBe(true)
  expect([opened, focused]).toEqual([[], [0, 0]])
})

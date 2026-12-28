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

it.each(['lies', 'hangs', 'gone'])('keeps the notification when the window that’s there doesn’t come up, and opens a new one with the next tap: focus %s', async focus => {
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

it('doesn’t wait for the first tap to be over when somebody taps again', async () => {
  const {tap, isUp} = tapDevice({windows: [{focus: 'lies'}]})
  await tap({wait: 500})
  expect(await tap()).toBe(true)
  expect(isUp()).toBe(true)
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
    {at: expect.any(Number), agent: 'Browser/1', windows: [{visible: false, focused: false, frozen: false}], looked: expect.any(Number), tried: [{did: 'focus', ended: 'done', ms: expect.any(Number)}, {did: 'open', ended: 'InvalidAccessError', ms: expect.any(Number)}], up: false, ms: expect.any(Number)},
    {at: expect.any(Number), agent: 'Browser/1', windows: [{visible: false, focused: false, frozen: false}], looked: expect.any(Number), tried: [{did: 'open', ended: 'done', ms: expect.any(Number)}], up: true, ms: expect.any(Number)},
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

it('comes to an end when the browser stops saying which windows there are', async () => {
  const {tap, slowDown, notes} = tapDevice({windows: [{focus: 'lies'}]})
  await tap({wait: 300})
  slowDown(Infinity)
  await vi.advanceTimersByTimeAsync(20_000)
  expect(notes()).toEqual([expect.objectContaining({up: false})])
})

it('leaves a window where it is if the notification leads nowhere in particular', async () => {
  const {tap, told, focused} = tapDevice({windows: [{}]})
  await tap({data: null})
  expect([told, focused]).toEqual([[], [0]])
})

it('still knows that a window doesn’t come up after something else brought achat to the screen', async () => {
  const hidden = there => Object.assign(there[0], {visibilityState: 'hidden'})
  const opensNext = async ({tap, there, focused}) => {
    there.splice(1) // the new one was closed
    hidden(there)
    const before = focused.length
    await tap()
    expect(focused).toHaveLength(before)
  }
  const fellBack = tapDevice({windows: [{focus: 'lies'}], isStrict: false})
  await fellBack.tap()
  await opensNext(fellBack)

  const twice = tapDevice({windows: [{focus: 'lies'}]})
  await twice.tap({wait: 500})
  await twice.tap()
  await opensNext(twice)

  const wasThere = tapDevice({windows: [{focus: 'lies'}]})
  await wasThere.tap()
  wasThere.there[0].visibilityState = 'visible'
  await wasThere.tap()
  await opensNext(wasThere)

  const noneThere = tapDevice({windows: [{focus: 'lies'}]})
  await noneThere.tap()
  const [stuck] = noneThere.there.splice(0)
  await noneThere.tap()
  noneThere.there.unshift(stuck)
  await opensNext(noneThere)
})

it('takes a window that comes up slowly for one that works', async () => {
  const {tap, there, opened, focused} = tapDevice({windows: [{}], takes: 2500})
  expect(await tap()).toBe(true)
  there[0].visibilityState = 'hidden'
  expect(await tap()).toBe(true)
  expect([opened, focused]).toEqual([[], [0, 0]])
})

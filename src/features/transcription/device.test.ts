import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'

const OFF = {automatic: false, crashed: false}
const started: (typeof import('./device'))[] = []
const start = async () => {
  vi.resetModules()
  started.push(await import('./device'))
  return started.at(-1)!
}
afterEach(() => started.splice(0).forEach(device => device.setLoaded(false)))
const hide = (state: 'hidden' | 'visible') => {
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue(state)
  document.dispatchEvent(new Event('visibilitychange'))
}

beforeEach(() => {
  localStorage.clear()
  vi.restoreAllMocks()
})

it('is off at first, and remembers being turned on', async () => {
  const device = await start()
  expect(device.current()).toEqual(OFF)
  device.setAutomatic(true)
  expect((await start()).current()).toEqual({automatic: true, crashed: false})
})

it('turns automatic off when the app ended while the model was in memory, and says so until it’s set again', async () => {
  const before = await start()
  before.setAutomatic(true)
  before.setLoaded(true)
  const after = await start()
  expect(after.current()).toEqual({automatic: false, crashed: true})
  expect((await start()).current()).toEqual({automatic: false, crashed: true})
  after.setAutomatic(true)
  expect((await start()).current()).toEqual({automatic: true, crashed: false})
})

it('doesn’t mistake leaving the app for a crash', async () => {
  const before = await start()
  before.setAutomatic(true)
  before.setLoaded(true)
  hide('hidden')
  expect((await start()).current()).toEqual({automatic: true, crashed: false})
})

it('watches again once the app is back in front', async () => {
  const before = await start()
  before.setAutomatic(true)
  before.setLoaded(true)
  hide('hidden')
  hide('visible')
  expect((await start()).current().crashed).toBe(true)
})

it('sees no crash once the model is gone, even if the app comes to the front later', async () => {
  const before = await start()
  before.setLoaded(true)
  before.setLoaded(false)
  hide('visible')
  expect((await start()).current().crashed).toBe(false)
})

it.each(['{', 'null', '{"automatic":"yes"}'])('is off when what was saved is damaged: %s', async saved => {
  localStorage.setItem('achat.transcription', saved)
  expect((await start()).current()).toEqual(OFF)
})

it('knows since when it has been on, while the app was open', async () => {
  vi.useFakeTimers({now: 1000})
  const before = await start()
  expect(before.automaticSince()).toBe(Infinity)
  before.setAutomatic(true)
  vi.setSystemTime(2000)
  before.setAutomatic(true)
  expect(before.automaticSince()).toBe(1000)
  expect((await start()).automaticSince()).toBe(2000)
  before.setAutomatic(false)
  expect(before.automaticSince()).toBe(Infinity)
  vi.useRealTimers()
})

it('leaves the note of another tab alone, until this one has the app to itself', async () => {
  localStorage.setItem('achat.transcription-loaded', '1')
  const device = await start()
  hide('hidden')
  hide('visible')
  expect(localStorage.getItem('achat.transcription-loaded')).toBe('1')
  expect(device.current().crashed).toBe(true)
})

it('forgets everything at sign-out, so the next account doesn’t publish text unasked', async () => {
  const device = await start()
  device.setAutomatic(true)
  device.setLoaded(true)
  device.forget()
  expect([device.current(), (await start()).current()]).toEqual([OFF, OFF])
})

describe('offering to do it automatically', () => {
  beforeEach(() => void vi.useFakeTimers({now: 1000}))
  afterEach(() => void vi.useRealTimers())

  it('happens under the newest voice message sent since the app was opened', async () => {
    const device = await start()
    const changed = vi.fn()
    device.subscribe(changed)
    device.sawYours({eventId: 'old', sentAt: 999})
    expect(device.offeredUnder()).toBeNull()
    expect(changed).not.toHaveBeenCalled()
    device.sawYours({eventId: 'first', sentAt: 1001})
    expect(changed).toHaveBeenCalledOnce()
    expect(device.offeredUnder()).toBe('first')
    device.sawYours({eventId: 'second', sentAt: 1002})
    device.sawYours({eventId: 'first', sentAt: 1001})
    expect(device.offeredUnder()).toBe('second')
  })

  it.each([true, false])('ends for good with an answer: %s', async automatic => {
    const device = await start()
    device.sawYours({eventId: 'first', sentAt: 1001})
    device.setAutomatic(automatic)
    expect(device.offeredUnder()).toBeNull()
    const later = await start()
    later.sawYours({eventId: 'second', sentAt: 1002})
    expect(later.offeredUnder()).toBeNull()
  })

  it('doesn’t happen after a crash', async () => {
    (await start()).setLoaded(true)
    const device = await start()
    device.sawYours({eventId: 'first', sentAt: 1001})
    expect(device.offeredUnder()).toBeNull()
  })

  it('starts over for the next account', async () => {
    const device = await start()
    device.setAutomatic(false)
    device.sawYours({eventId: 'first', sentAt: 1001})
    device.forget()
    expect(device.offeredUnder()).toBeNull()
    device.sawYours({eventId: 'theirs', sentAt: 1001})
    expect(device.offeredUnder()).toBe('theirs')
  })

  it('covers what was sent while the model was still downloading', async () => {
    const device = await start()
    vi.setSystemTime(5000)
    device.setAutomatic(true, 1001)
    expect(device.automaticSince()).toBe(1001)
  })
})

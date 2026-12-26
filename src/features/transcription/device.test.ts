import {beforeEach, expect, it, vi} from 'vitest'

const start = async () => {
  vi.resetModules()
  return import('./device')
}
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
  expect(device.current()).toEqual({automatic: false, crashed: false})
  device.setAutomatic(true)
  expect((await start()).current()).toEqual({automatic: true, crashed: false})
})

it('turns automatic off when the app ended while the model was busy, and says so until it’s set again', async () => {
  const before = await start()
  before.setAutomatic(true)
  before.notes.begin()
  const after = await start()
  expect(after.current()).toEqual({automatic: false, crashed: true})
  expect((await start()).current()).toEqual({automatic: false, crashed: true})
  after.setAutomatic(true)
  expect((await start()).current()).toEqual({automatic: true, crashed: false})
})

it('doesn’t mistake leaving the app for a crash', async () => {
  const before = await start()
  before.setAutomatic(true)
  before.notes.begin()
  hide('hidden')
  expect((await start()).current()).toEqual({automatic: true, crashed: false})
})

it('watches again once the app is back in front', async () => {
  const before = await start()
  before.setAutomatic(true)
  before.notes.begin()
  hide('hidden')
  hide('visible')
  expect((await start()).current().crashed).toBe(true)
})

it('sees no crash once the model is done, even if the app comes to the front later', async () => {
  const before = await start()
  before.notes.begin()
  before.notes.end()
  hide('visible')
  expect((await start()).current().crashed).toBe(false)
})

it.each(['{', 'null', '{"automatic":"yes"}'])('is off when what was saved is damaged: %s', async saved => {
  localStorage.setItem('achat.transcription', saved)
  expect((await start()).current()).toEqual({automatic: false, crashed: false})
})

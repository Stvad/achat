import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {createDrafts, forgetDrafts, hasDrafts} from './drafts'

beforeEach(() => localStorage.clear())
afterEach(() => void vi.unstubAllGlobals())

it('keeps what was written, for each place and each account', async () => {
  createDrafts('@me:x').save('text', '!a room:x', {text: 'half'})
  createDrafts('@me:x').save('caption', '!a room:x', 'look')
  expect(await hasDrafts()).toBe(true)
  expect([...createDrafts('@me:x').saved('text')]).toEqual([['!a room:x', {text: 'half'}]])
  expect([...createDrafts('@you:x').saved('text')]).toEqual([])
  const drafts = createDrafts('@me:x')
  drafts.save('text', '!a room:x', null)
  expect([...drafts.saved('text')]).toEqual([])
  expect([...drafts.saved('caption')]).toEqual([['!a room:x', 'look']])
})

it('writes nothing after signing out, whatever is still under way', async () => {
  const drafts = createDrafts('@me:x')
  drafts.save('text', '!a', {text: 'half'})
  await forgetDrafts()
  drafts.save('text', '!a', {text: 'it didn’t send'})
  expect([...drafts.saved('text')]).toEqual([])
  expect(localStorage.length).toBe(0)
})

it('leaves alone what a newer tab wrote, once this one has lost its place', () => {
  const frozen = createDrafts('@me:x')
  frozen.save('text', '!a', {text: 'old'})
  createDrafts('@me:x').save('text', '!a', {text: 'newer'}) // in the other tab
  frozen.save('text', '!a', {text: 'old, and didn’t send'})
  expect(frozen.saved('text').get('!a')).toEqual({text: 'newer'})
})

it('goes on when there’s no room, and leaves out what can’t be read', () => {
  localStorage.setItem('achat.draft @me:x text !a', '{"text":')
  const drafts = createDrafts('@me:x')
  expect([...drafts.saved('text')]).toEqual([])
  const getItem = localStorage.getItem.bind(localStorage)
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  const setItem = vi.fn(() => { throw new Error('full') })
  vi.stubGlobal('localStorage', {setItem, getItem})
  drafts.save('text', '!a', {text: 'half'})
  expect(setItem).toHaveBeenCalled()
  vi.restoreAllMocks()
})

it('takes it that something would be lost when the browser can’t tell', async () => {
  vi.useFakeTimers()
  vi.stubGlobal('indexedDB', {open: () => ({})}) // never answers
  const asked = hasDrafts()
  await vi.advanceTimersByTimeAsync(5000)
  expect(await asked).toBe(true)
  vi.useRealTimers()
})

import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {closeDrafts, createDrafts, forgetDrafts, hasDrafts} from './drafts'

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
  expect(await hasDrafts()).toBe(false)
})

it('leaves alone what a newer tab wrote, once this one has lost its place', () => {
  const frozen = createDrafts('@me:x')
  frozen.save('text', '!a', {text: 'old'})
  closeDrafts()
  localStorage.setItem('achat.draft @me:x text !a', '{"text":"newer"}') // the other tab
  frozen.save('text', '!a', {text: 'old, and didn’t send'})
  expect(frozen.saved('text').get('!a')).toEqual({text: 'newer'})
})

it('goes on when there’s no room, and leaves out what can’t be read', () => {
  localStorage.setItem('achat.draft @me:x text !a', '{"text":')
  const drafts = createDrafts('@me:x')
  expect([...drafts.saved('text')]).toEqual([])
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  const setItem = vi.fn(() => { throw new Error('full') })
  vi.stubGlobal('localStorage', {setItem})
  drafts.save('text', '!a', {text: 'half'})
  expect(setItem).toHaveBeenCalled()
  vi.restoreAllMocks()
})

import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {createCalm, forgetCalm} from './calm'

beforeEach(() => {
  localStorage.clear()
  vi.useFakeTimers()
})
afterEach(() => void vi.useRealTimers())
const later = (ms: number) => vi.setSystemTime(Date.now() + ms)

it('says since when nothing came, also after a restart', () => {
  const calm = createCalm('@me:x')
  const start = Date.now()
  calm.see('!a:x', '$1')
  later(1000)
  calm.see('!a:x', '$1')
  expect(calm.since('!a:x')).toBe(start)
  later(1000)
  expect(createCalm('@me:x').since('!a:x')).toBe(start)
  const again = createCalm('@me:x')
  again.see('!a:x', '$2')
  expect(again.since('!a:x')).toBe(start + 2000)
  expect(again.since('!other:x')).toBe(Date.now())
})

it('starts again with a message that can’t be read yet, but not with the same one', () => {
  const calm = createCalm('@me:x')
  calm.see('!a:x', '$1')
  const start = Date.now()
  calm.look('!a:x', null)
  later(1000)
  calm.look('!a:x', '$locked')
  expect(calm.since('!a:x')).toBe(start + 1000)
  later(1000)
  calm.look('!a:x', '$locked')
  expect(createCalm('@me:x').since('!a:x')).toBe(start + 1000)
})

it('goes by no clock that was put back, nor by a note that makes no sense', () => {
  const calm = createCalm('@me:x')
  calm.see('!a:x', '$1')
  later(-60_000)
  expect(createCalm('@me:x').since('!a:x')).toBe(Date.now())
  localStorage.setItem('achat.calm @me:x', '{"!a:x": {"newest": "$1", "since": "long ago"}, "!b:x": 7}')
  expect(['!a:x', '!b:x'].map(createCalm('@me:x').since)).toEqual([Date.now(), Date.now()])
  localStorage.setItem('achat.calm @me:x', '7')
  expect(createCalm('@me:x').since('!a:x')).toBe(Date.now())
})

it('leaves nothing on the device', async () => {
  const calm = createCalm('@me:x')
  calm.see('!a:x', '$1')
  calm.forget('!a:x')
  expect(localStorage.length).toBe(0)
  calm.see('!a:x', '$1')
  await forgetCalm()
  expect(localStorage.length).toBe(0)
})

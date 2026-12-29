import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {afterEach, expect, it, vi} from 'vitest'
import {TextsWhileAsleep} from './textsWhileAsleep'

afterEach(() => vi.unstubAllGlobals())
const open = async (kept: Map<string, string>, {fails = false, follows = true} = {}) => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('Notification', class { static { if (follows) Object.assign(this.prototype, {renotify: false}) } })
  vi.stubGlobal('caches', {open: async () => ({
    match: async (path: string) => kept.has(path) ? new Response(kept.get(path)) : undefined,
    put: async (path: string, answer: Response) => { if (fails) throw new Error('no storage'); kept.set(path, await answer.text()) },
    delete: async (path: string) => kept.delete(path),
  })})
  const page = document.createElement('div')
  await act(async () => createRoot(page).render(<TextsWhileAsleep />))
  const box = page.querySelector('input')
  return {page, box, tap: () => act(async () => box!.click())}
}

it('is off until somebody turns it on, and says what can go wrong', async () => {
  const kept = new Map<string, string>()
  const {page, box, tap} = await open(kept)
  expect(box!.checked).toBe(false)
  expect(page.textContent).toMatch(/this device can be signed out/)
  await tap()
  expect([box!.checked, [...kept]]).toEqual([true, [['/texts-while-asleep', '{"on":true}']]])
  expect((await open(kept)).box!.checked, 'the next time').toBe(true)
  await tap()
  expect([box!.checked, kept.size]).toEqual([false, 0])
})

it('stays off, and says so, if that can’t be kept', async () => {
  const {page, box, tap} = await open(new Map(), {fails: true})
  await tap()
  expect(box!.checked).toBe(false)
  expect(page.querySelector('[role=alert]')!.textContent).toMatch(/no storage/)
})

it('isn’t there where a text can’t follow a notification', async () => {
  expect((await open(new Map(), {follows: false})).box).toBeNull()
})

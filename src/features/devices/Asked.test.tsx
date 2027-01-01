import {act} from 'react'
import {createRoot, type Root} from 'react-dom/client'
import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {AppProvider} from '@/app/context'
import {screenHref, settingsHref} from '@/app/route'
import {standIn} from '@/chat/chat.testing'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {Asked} from './Asked'
import {ANOTHER_DEVICE} from './screen'

let page: HTMLElement
let root: Root
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  page = document.createElement('div')
  root = createRoot(page)
})
afterEach(async () => {
  await act(async () => root.unmount())
  localStorage.clear()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})
const show = (id: string, decline = () => {}, canVerify = true) => act(async () => root.render(
  <AppProvider key={id} chat={standIn({verification: {asked: () => ({id, canVerify}), decline}})} runtime={resolveFacetRuntimeSync([])}><Asked /></AppProvider>))

it('says what to do after a No, and then asks about no device for a day', async () => {
  vi.useFakeTimers({toFake: ['Date']})
  const decline = vi.fn()
  await show('first', decline)
  await act(async () => [...page.querySelectorAll('button')].find(({textContent}) => textContent === 'No')!.click())
  expect(decline).toHaveBeenCalledOnce()
  expect(page.textContent).toContain('someone else may know your password')
  expect(page.querySelector('a')?.getAttribute('href'), 'where that device can be signed out').toBe(settingsHref)
  await show('second')
  expect(page.textContent).toBe('')
  vi.setSystemTime(Date.now() + 25 * 3_600_000)
  await show('third')
  expect(page.textContent).toContain('Did you just sign in somewhere?')
})

it.each([
  [true, 'Did you just sign in somewhere?', 'Yes, show my devices', settingsHref],
  [false, 'wants to compare emoji with this one. Did you start that?', 'Yes, go on', screenHref(ANOTHER_DEVICE)],
])('asks for what this device can do, and leads there (has the keys: %s)', async (canVerify, says, name, href) => {
  const decline = vi.fn()
  await show('one', decline, canVerify)
  expect(page.textContent).toContain(says)
  const link = page.querySelector('a')!
  expect([link.textContent, link.getAttribute('href')]).toEqual([name, href])
  expect(decline).not.toHaveBeenCalled()
  await act(async () => page.querySelector('button')!.click())
  expect(decline).toHaveBeenCalledOnce()
})

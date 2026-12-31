import {act} from 'react'
import {createRoot, type Root} from 'react-dom/client'
import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {AppProvider} from '@/app/context'
import {standIn} from '@/chat/chat.testing'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {Asked} from './Asked'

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
const show = (id: string, decline = () => {}) => act(async () => root.render(
  <AppProvider key={id} chat={standIn({verification: {asked: () => ({id, canVerify: true}), decline}})} runtime={resolveFacetRuntimeSync([])}><Asked /></AppProvider>))

it('says what to do after a No, and then asks about no device for a day', async () => {
  vi.useFakeTimers({toFake: ['Date']})
  const decline = vi.fn()
  await show('first', decline)
  await act(async () => [...page.querySelectorAll('button')].find(({textContent}) => textContent === 'No')!.click())
  expect(decline).toHaveBeenCalledOnce()
  expect(page.textContent).toContain('someone else may know your password')
  await show('second')
  expect(page.textContent).toBe('')
  vi.setSystemTime(Date.now() + 25 * 3_600_000)
  await show('third')
  expect(page.textContent).toContain('Did you just sign in somewhere?')
})

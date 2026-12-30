import {act} from 'react'
import {createRoot, type Root} from 'react-dom/client'
import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {AppProvider} from '@/app/context'
import type {Message, UploadOnItsWay} from '@/chat/api'
import {standIn} from '@/chat/chat.testing'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {Upload} from './Picture'

let page: HTMLElement
let root: Root
const message = {id: 'film', roomId: '!r', mine: true, status: 'sending', attachment: {}} as unknown as Message
const show = async (over: Partial<UploadOnItsWay> | null) => {
  const way = over && {size: 8e6, sent: 8e6, beganAt: performance.now(), allOutAt: performance.now(), isIn: false, usualSpeed: 400_000, goesOn: false, ...over}
  await act(async () => root.render(<AppProvider chat={standIn({uploads: {of: () => way}})} runtime={resolveFacetRuntimeSync([])}><Upload message={message} /></AppProvider>))
}
const bar = () => page.querySelector('progress')!
const pass = (ms: number) => act(async () => void vi.advanceTimersByTime(ms))
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.useFakeTimers({toFake: ['setInterval', 'clearInterval', 'performance']})
  page = document.body.appendChild(document.createElement('div'))
  root = createRoot(page)
})
afterEach(async () => {
  await act(async () => root.unmount())
  expect(vi.getTimerCount(), 'nothing goes on').toBe(0)
  page.remove()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

it('goes on by itself while nothing is heard of the file, until the server has it', async () => {
  await show(null)
  expect([bar().getAttribute('value'), page.textContent]).toEqual(['0', ''])
  await show({})
  await pass(5_000)
  expect(bar().value).toBeCloseTo(.25)
  await pass(5_000)
  expect(bar().value).toBeCloseTo(.5)
  expect(page.textContent).toBe('The server is taking it in, a few seconds more')
  await show({isIn: true})
  expect(bar().value).toBe(1)
  expect(vi.getTimerCount()).toBe(0)
})

it('only moves where nobody knows how long it takes', async () => {
  await show({usualSpeed: null})
  await pass(5_000)
  expect([bar().hasAttribute('value'), page.textContent]).toEqual([false, 'The server is taking it in'])
})

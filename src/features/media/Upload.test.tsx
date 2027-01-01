import {act} from 'react'
import {createRoot, type Root} from 'react-dom/client'
import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {AppProvider} from '@/app/context'
import {messageExtrasFacet} from '@/app/extensionPoints'
import {SECOND_TAP_MS} from '@/app/settled'
import type {Message, UploadOnItsWay} from '@/chat/api'
import {standIn} from '@/chat/chat.testing'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {unsentFeature} from '../unsent'
import {mediaFeature} from '.'

/** As achat itself finds it. */
const {Component: Upload} = resolveFacetRuntimeSync(mediaFeature).read(messageExtrasFacet).find(({id}) => id === 'upload')!
let page: HTMLElement
let root: Root
const message = {id: 'film', roomId: '!r', mine: true, status: 'sending', attachment: {}} as unknown as Message
const show = async (over: Partial<UploadOnItsWay> | null) => {
  const way = over && {size: 8e6, sent: 8e6, beganAt: performance.now(), allOutAt: performance.now(), isIn: false, usualSpeed: 400_000, goesOn: false, ...over}
  await act(async () => root.render(<AppProvider chat={standIn({uploads: {of: () => way}, outbox: {canDrop: () => true, drop}})} runtime={resolveFacetRuntimeSync(unsentFeature)}><Upload message={message} /></AppProvider>))
}
const drop = vi.fn(async () => {})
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
  expect([bar().getAttribute('value'), page.textContent]).toEqual(['0', 'Cancel'])
  await show({})
  await pass(5_000)
  expect(bar().value).toBeCloseTo(.25)
  await pass(5_000)
  expect(bar().value).toBeCloseTo(.5)
  expect(page.textContent).toBe('The server is taking it in, a few seconds moreCancel')
  await show({isIn: true})
  expect(bar().value).toBe(1)
  expect(vi.getTimerCount()).toBe(0)
})

it('only moves where nobody knows how long it takes', async () => {
  await show({usualSpeed: null})
  await pass(5_000)
  expect([bar().hasAttribute('value'), page.textContent]).toEqual([false, 'The server is taking it inCancel'])
})

it('is given up by “Cancel”, and the second half of a double tap doesn’t hit the one that comes under the finger', async () => {
  await show({})
  const tap = () => act(async () => page.querySelector('button')!.click())
  await pass(SECOND_TAP_MS)
  await tap()
  await tap()
  expect(drop).toHaveBeenCalledOnce()
  expect(drop).toHaveBeenCalledWith(message)
  await pass(SECOND_TAP_MS)
  await tap()
  expect(drop).toHaveBeenCalledTimes(2)
})

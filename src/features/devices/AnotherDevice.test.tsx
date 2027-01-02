import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {AppProvider} from '@/app/context'
import {startTapping} from '@/app/settled.testing'
import {standIn} from '@/chat/chat.testing'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {AnotherDevice} from './AnotherDevice'

beforeEach(() => void vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true))
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

const [FIRST, AGAIN] = ['press “Verify” beside this one', 'press “Verify again” beside this one']
it.each([
  [false, [FIRST], [AGAIN]],
  [true, [AGAIN, 'It’s one that’s verified already'], [FIRST]],
])('names the button that the other device shows for this one (counts as verified: %s)', async (isKeyless, says, not) => {
  const page = document.createElement('div')
  const root = createRoot(page)
  const chat = standIn({verification: {current: () => ({step: 'waiting', asked: true}), isKeyless: () => isKeyless, stop: () => {}, match: async () => {}, differ: async () => {}}})
  await act(async () => root.render(<AppProvider chat={chat} runtime={resolveFacetRuntimeSync([])}><AnotherDevice /></AppProvider>))
  for (const words of says) expect(page.textContent).toContain(words)
  for (const words of not) expect(page.textContent).not.toContain(words)
  await act(async () => root.unmount())
})

it.each([true, undefined])('offers to ask again only once that takes long: %s', async isSlow => {
  const page = document.createElement('div')
  const root = createRoot(page)
  const chat = standIn({verification: {current: () => ({step: 'waiting', asked: true, isSlow}), isKeyless: () => false, stop: () => {}, match: async () => {}, differ: async () => {}}})
  await act(async () => root.render(<AppProvider chat={chat} runtime={resolveFacetRuntimeSync([])}><AnotherDevice /></AppProvider>))
  expect([...page.querySelectorAll('button')].map(({textContent}) => textContent)).toEqual(isSlow ? ['Ask again', 'Cancel'] : ['Cancel'])
  await act(async () => root.unmount())
})

it('asks the others only when told to, and calls it off however it’s left', async () => {
  const page = document.createElement('div')
  const root = createRoot(page)
  const [join, stop] = [vi.fn(async () => {}), vi.fn()]
  await act(async () => root.render(<AppProvider chat={standIn({verification: {current: () => null, isKeyless: () => false, join, stop}})} runtime={resolveFacetRuntimeSync([])}><AnotherDevice /></AppProvider>))
  expect(join).not.toHaveBeenCalled()
  await act(async () => page.querySelector('button')!.click())
  expect([join, stop].map(({mock}) => mock.calls.length)).toEqual([1, 0])
  await act(async () => root.unmount())
  expect(stop).toHaveBeenCalledOnce()
})

it('asks again when the other device said that they match and the keys never came', async () => {
  const page = document.createElement('div')
  const root = createRoot(page)
  const join = vi.fn(async () => {})
  const clock = startTapping()
  await act(async () => root.render(<AppProvider chat={standIn({verification: {current: () => ({step: 'matched', isSlow: true, isKeyless: true}), isKeyless: () => true, join, stop: () => {}}})} runtime={resolveFacetRuntimeSync([])}><AnotherDevice /></AppProvider>))
  await clock.pass(1000)
  await clock.tap([...page.querySelectorAll('button')].find(({textContent}) => textContent === 'Start again'))
  expect(join).toHaveBeenCalledOnce()
  await act(async () => root.unmount())
})

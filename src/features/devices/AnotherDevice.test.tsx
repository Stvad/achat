import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {AppProvider} from '@/app/context'
import {standIn} from '@/chat/chat.testing'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {AnotherDevice} from './AnotherDevice'

beforeEach(() => void vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true))
afterEach(() => void vi.unstubAllGlobals())

it.each([
  [false, ['press “Verify” beside this one'], ['Verify again']],
  [true, ['press “Verify again” beside this one', 'It’s one that’s verified already'], ['press “Verify” ']],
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

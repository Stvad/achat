import {act} from 'react'
import {createRoot, type Root} from 'react-dom/client'
import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {AppProvider} from '@/app/context'
import type {Comparison} from '@/chat/api'
import {standIn} from '@/chat/chat.testing'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {Comparing} from './Comparing'

let page: HTMLElement
let root: Root
const [again, close] = [vi.fn(), vi.fn()]
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  page = document.body.appendChild(document.createElement('div'))
  root = createRoot(page)
})
afterEach(async () => {
  await act(async () => root.unmount())
  page.remove()
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})
const show = (now: Comparison) => act(async () => root.render(
  <AppProvider chat={standIn({verification: {match: async () => {}, differ: async () => {}}})} runtime={resolveFacetRuntimeSync([])}><Comparing now={now} again={again} close={close} waiting="" done="" /></AppProvider>))
const buttons = () => [...page.querySelectorAll('button')].map(({textContent}) => textContent)

it('says what may be the matter once the other device takes long, and offers to start again', async () => {
  await show({step: 'matched', isSlow: false})
  expect(buttons()).toEqual(['Cancel'])
  await show({step: 'matched', isSlow: true})
  expect(page.textContent).toContain('its answer may have got lost on the way')
  expect(buttons()).toEqual(['Start again', 'Cancel'])
  await show({step: 'matched', isSlow: true, isKeyless: true})
  expect(page.textContent).toContain('counts as verified now, but your keys didn’t arrive')
  expect(page.textContent).not.toContain('Almost done')
  expect(buttons()).toEqual(['Start again', 'Cancel'])
})

it('doesn’t say that nothing was verified when only the keys are missing', async () => {
  await show({step: 'ended', why: 'keyless'})
  expect(page.textContent).toContain('This device counts as verified now, but your keys didn’t arrive')
  expect(page.textContent).not.toContain('Not verified')
  expect(buttons()).toEqual(['Try again', 'Close'])
})

it('says only that it couldn’t ask when nothing was compared', async () => {
  await show({step: 'ended', why: 'unasked'})
  expect(page.textContent).toContain('The other device can’t be asked right now. Nothing was verified.')
  expect(buttons()).toEqual(['Try again', 'Close'])
})

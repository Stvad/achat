import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {afterEach, expect, it, vi} from 'vitest'
import {AppProvider} from '@/app/context'
import {verifyHref} from '@/app/route'
import {standIn} from '@/chat/chat.testing'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {Asked} from './Asked'

const BEA = '@bea:x'
afterEach(() => vi.unstubAllGlobals())

it('says who wants to compare, by their id too, leads to them, and takes a No', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const page = document.createElement('div')
  const root = createRoot(page)
  const decline = vi.fn()
  const draw = (asked: {id: string; personId: string} | null) => act(async () => root.render(
    <AppProvider chat={standIn({people: {lookUp: async id => ({id, name: 'Bea ✅', me: false, picture: null})}, verifyPerson: {asked: () => asked, decline}})} runtime={resolveFacetRuntimeSync([])}><Asked /></AppProvider>))
  await draw({id: '1', personId: BEA})
  expect(page.textContent).toContain(`Bea (${BEA}) wants to compare emoji with you`)
  expect(page.querySelector('a')!.getAttribute('href')).toBe(verifyHref(BEA))
  expect(decline).not.toHaveBeenCalled()
  await act(async () => [...page.querySelectorAll('button')].find(({textContent}) => textContent === 'No')!.click())
  expect(decline).toHaveBeenCalledOnce()
  await draw(null)
  expect(page.textContent).toBe('')
  await act(async () => root.unmount())
})

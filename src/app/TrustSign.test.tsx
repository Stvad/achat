import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {beforeEach, expect, it, vi} from 'vitest'
import type {ChatApi, Doubt, Identity} from '@/chat/api'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {AppProvider} from './context'
import {Doubts} from './Doubts'
import {plainName, TrustSign} from './TrustSign'

beforeEach(() => vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true))
const page = document.createElement('div')
const show = async (what: React.ReactNode, {identity = null as Identity | null, doubts = [] as Doubt[]} = {}) => {
  const chat = {subscribe: () => () => {}, version: () => 0, identities: {of: () => identity, doubts: () => doubts}} as unknown as ChatApi
  const root = createRoot(page)
  await act(async () => root.render(<AppProvider chat={chat} runtime={resolveFacetRuntimeSync([])}>{what}</AppProvider>))
  const html = page.innerHTML
  await act(async () => root.unmount())
  return html
}

it.each([
  [null, ''], [{trust: 'none', unconfirmed: []}, ''], [{trust: 'unverified', unconfirmed: ['TV']}, ''],
  [{trust: 'verified', unconfirmed: []}, 'aria-label="Verified"'], [{trust: 'verified', unconfirmed: ['TV']}, 'data-warns'], [{trust: 'changed', unconfirmed: []}, 'data-warns'],
] as [Identity | null, string][])('has a sign for %j', async (identity, contains) => {
  const html = await show(<TrustSign personId="@bea:x" />, {identity})
  if (contains) expect(html).toContain(contains)
  else expect(html).toBe('')
})

it.each([['Bea ✅', 'Bea'], ['✔️ Bea 🛡️', 'Bea'], ['Bea', 'Bea'], ['Zoë 🐶', 'Zoë 🐶'], ['Bea\u00a0\u00a0\u00a0☑', 'Bea'], ['✅', '·']])('takes the marks out of the name %s', (name, expected) => expect(plainName(name)).toBe(expected))

const doubt = (over: Partial<Doubt>): Doubt => ({person: {id: '@bea:x', name: 'Bea', me: false, picture: null}, trust: 'verified', unconfirmed: [], ...over})
it('asks whether someone whose identity changed is still the same', async () => {
  expect(await show(<Doubts roomId="!r" />, {doubts: [doubt({trust: 'changed'})]})).toContain('Is this still Bea?')
  const html = await show(<Doubts roomId="!r" />, {doubts: [doubt({unconfirmed: ['TV']})]})
  expect(html).toContain('a device they haven’t confirmed')
  expect(html).not.toContain('Is this still')
})

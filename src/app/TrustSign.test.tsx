import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {beforeEach, expect, it, vi} from 'vitest'
import type {Doubt, Identity} from '@/chat/api'
import {standIn} from '@/chat/chat.testing'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {AppProvider} from './context'
import {Doubts} from './Doubts'
import {verifyHref} from './route'
import {plainName, TrustSign} from './TrustSign'

beforeEach(() => vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true))
const IS_IT_BEA = 'Is this still Bea?'
const page = document.createElement('div')
const show = async (what: React.ReactNode, {identity = null as Identity | null, doubts = [] as Doubt[]} = {}) => {
  const chat = standIn({identities: {of: () => identity, doubts: () => doubts}})
  const root = createRoot(page)
  await act(async () => root.render(<AppProvider chat={chat} runtime={resolveFacetRuntimeSync([])}>{what}</AppProvider>))
  const html = page.innerHTML
  await act(async () => root.unmount())
  return html
}

it.each([
  [null, ''], [{trust: 'none', unconfirmed: []}, ''], [{trust: 'unverified', unconfirmed: ['TV']}, ''],
  [{trust: 'verified', unconfirmed: []}, 'Verified'], [{trust: 'verified', unconfirmed: ['TV']}, 'Verified, but signed in on an unconfirmed device'], [{trust: 'changed', unconfirmed: []}, 'No longer verified'],
] as [Identity | null, string][])('has a sign for %j', async (identity, says) => {
  const html = await show(<TrustSign personId="@bea:x" />, {identity})
  if (!says) return expect(html).toBe('')
  expect(html).toContain(`aria-label="${says}"`)
  expect(html.includes('data-warns')).toBe(says !== 'Verified')
  expect(await show(<TrustSign personId="@bea:x" link />, {identity})).toMatch(new RegExp(`^<a [^>]*href="${verifyHref('@bea:x')}" aria-label="${says}"`))
})

it.each([['Bea ✅', 'Bea'], ['✔️ Bea 🛡️', 'Bea'], ['Bea', 'Bea'], ['Zoë 🐶', 'Zoë 🐶'], ['Bea\u00a0\u00a0\u00a0☑', 'Bea'], ['✅', '·']])('takes the marks out of the name %s', (name, expected) => expect(plainName(name)).toBe(expected))

const doubt = (over: Partial<Doubt>): Doubt => ({person: {id: '@bea:x', name: 'Bea', me: false, picture: null}, trust: 'verified', unconfirmed: [], ...over})
it('asks whether someone whose identity changed is still the same', async () => {
  expect(await show(<Doubts roomId="!r" />, {doubts: [doubt({trust: 'changed'})]})).toContain(IS_IT_BEA)
  const html = await show(<Doubts roomId="!r" />, {doubts: [doubt({unconfirmed: ['TV']})]})
  expect(html).toContain('a device they haven’t confirmed')
  expect(html).not.toContain(IS_IT_BEA)
})

it('warns of everybody there is something to say about, by a name without signs of their own, and leads to each', async () => {
  const [ann, bea] = ['@ann:x', '@bea:x'].map(id => ({id, name: `${id.slice(1, 4)} ✅`, me: false, picture: null}))
  const html = await show(<Doubts roomId="!r" />, {doubts: [doubt({person: ann, trust: 'changed'}), doubt({person: bea, unconfirmed: ['TV', 'Tablet']})]})
  for (const words of ['Is this still ann?', 'bea is signed in on 2 devices they haven’t confirmed', ...[ann, bea].map(({id}) => `href="${verifyHref(id)}"`)]) expect(html).toContain(words)
  expect(html).not.toContain('✅')
})

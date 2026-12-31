import {act} from 'react'
import {createRoot, type Root} from 'react-dom/client'
import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {AppProvider} from '@/app/context'
import type {Comparison, Identity} from '@/chat/api'
import {standIn} from '@/chat/chat.testing'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {VerifyPerson} from './VerifyPerson'

const BEA = '@bea:x'
let page: HTMLElement
let root: Root
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  page = document.createElement('div')
  root = createRoot(page)
})
afterEach(async () => {
  await act(async () => root.unmount())
  vi.unstubAllGlobals()
})
const show = ({trust = 'unverified', canVerify = true, asked = false, now}: {trust?: Identity['trust']; canVerify?: boolean; asked?: boolean; now?: Comparison}) => {
  const identity: Identity = {trust, unconfirmed: []}
  const chat = standIn({
    people: {lookUp: async () => ({id: BEA, name: 'Bea', me: false, picture: null})}, identities: {look: async () => identity, of: () => identity},
    verifyPerson: {current: () => (now ? {personId: BEA, now} : null), canVerify: () => canVerify, asked: () => (asked ? {id: '1', personId: BEA} : null), stop: () => {}},
  })
  return act(async () => root.render(<AppProvider chat={chat} runtime={resolveFacetRuntimeSync([])}><VerifyPerson argument={BEA} /></AppProvider>))
}
const buttons = () => [...page.querySelectorAll('button')].map(({textContent}) => textContent)

it('offers to compare only with the account’s keys, and says where to get them', async () => {
  await show({canVerify: false})
  expect(buttons()).toEqual([])
  expect(page.querySelector('a')?.textContent).toBe('get your keys onto this device')
  await show({})
  expect(buttons()).toEqual(['Ask Bea to compare'])
  await show({asked: true})
  expect(buttons()).toEqual(['Compare emoji now'])
})

it('warns of somebody whose identity has changed, and offers to compare again', async () => {
  await show({trust: 'changed'})
  expect(page.textContent).toContain('Bea isn’t verified any more')
  expect(buttons()).toEqual(['Ask Bea to compare'])
})

it('says what may have happened when a question is called off, and what to do when the emoji differ', async () => {
  await show({now: {step: 'ended', why: 'declined'}})
  expect(page.textContent).toContain('you both asked at the same moment')
  expect(buttons()).toEqual(['Try again', 'Close'])
  await show({now: {step: 'ended', why: 'different'}})
  expect(page.textContent).toContain('You didn’t see the same')
})

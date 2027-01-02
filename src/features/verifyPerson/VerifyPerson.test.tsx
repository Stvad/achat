import {act} from 'react'
import {createRoot, type Root} from 'react-dom/client'
import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {AppProvider} from '@/app/context'
import {recoveryHref} from '@/app/route'
import {startTapping} from '@/app/settled.testing'
import type {Comparison, Identity} from '@/chat/api'
import {standIn} from '@/chat/chat.testing'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {VerifyPerson} from './VerifyPerson'

const BEA = '@bea:x'
const VERIFIED = 'You’ve verified Bea.'
let page: HTMLElement
let root: Root
const [start, match, differ, stop] = [vi.fn<(personId: string) => Promise<void>>(async () => {}), vi.fn(async () => {}), vi.fn(async () => {}), vi.fn()]
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  page = document.createElement('div')
  root = createRoot(page)
})
afterEach(async () => {
  await act(async () => root.unmount())
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.clearAllMocks()
  vi.unstubAllGlobals()
})
const show = ({trust = 'unverified', unconfirmed = [], canVerify = true, asked = false, now, look = async () => {}, personId = BEA}: Partial<Identity> & {canVerify?: boolean; asked?: boolean; now?: Comparison; look?: () => Promise<void>; personId?: string}) => {
  const identity: Identity = {trust, unconfirmed}
  const chat = standIn({
    people: {lookUp: async () => ({id: BEA, name: 'Bea ✅', me: false, picture: null})}, identities: {look: async () => { await look(); return identity }, of: () => identity},
    verifyPerson: {current: () => (now ? {personId, now} : null), canVerify: () => canVerify, asked: () => (asked ? {id: '1', personId: BEA} : null), start, match, differ, stop},
  })
  return act(async () => root.render(<AppProvider chat={chat} runtime={resolveFacetRuntimeSync([])}><VerifyPerson argument={BEA} /></AppProvider>))
}
const buttons = () => [...page.querySelectorAll('button')].map(({textContent}) => textContent)

it('offers to compare only with the account’s keys, and says where to get them', async () => {
  await show({canVerify: false})
  expect(buttons()).toEqual([])
  expect([page.querySelector('a')?.textContent, page.querySelector('a')?.getAttribute('href')]).toEqual(['get your keys onto this device', recoveryHref])
  await show({})
  expect(buttons()).toEqual(['Ask Bea to compare'])
  await show({asked: true})
  expect(buttons()).toEqual(['Compare emoji now'])
})

it('says nothing about who somebody is until it has looked anew', async () => {
  await show({trust: 'verified', look: () => new Promise(() => {})})
  expect(page.textContent).not.toContain(VERIFIED)
})

it('warns of somebody whose identity has changed, and offers to compare again', async () => {
  await show({trust: 'changed'})
  expect(page.textContent).toContain('Bea isn’t verified any more')
  expect(buttons()).toEqual(['Ask Bea to compare'])
})

it('says what may have happened when a question is called off, and what to do when the emoji differ', async () => {
  const clock = startTapping()
  await show({now: {step: 'ended', why: 'declined'}})
  expect(page.textContent).toContain('you both asked at the same moment')
  expect(buttons()).toEqual(['Try again', 'Close'])
  await clock.pass(1000)
  await clock.tap(page.querySelector('button')!)
  expect(start.mock.calls).toEqual([[BEA]])
  await show({asked: true, now: {step: 'ended', why: 'declined'}})
  expect(buttons(), 'they asked again meanwhile').toEqual(['Compare emoji now'])
  await show({now: {step: 'ended', why: 'different'}})
  for (const words of ['You didn’t see the same', 'nothing was verified', 'Someone may be in between', 'don’t write anything private to Bea']) expect(page.textContent).toContain(words)
})

it('says who somebody is only as far as that’s known, with their id beside the name that they chose', async () => {
  await show({trust: 'verified'})
  expect([page.querySelector('h3')?.textContent, page.textContent?.includes(BEA)]).toEqual(['Bea', true])
  expect(page.textContent).toContain(VERIFIED)
  expect(buttons()).toEqual([])
  await show({trust: 'verified', unconfirmed: ['TV', 'Tablet']})
  expect(page.textContent).toContain('Bea is signed in on something they haven’t confirmed: “TV”, “Tablet”')
  for (const trust of ['unverified', 'changed', 'none'] as const) {
    await show({trust})
    expect(page.textContent, trust).not.toContain(VERIFIED)
  }
  expect(buttons(), 'with nothing to check').toEqual([])
})

it('says nothing of who it is, and offers nothing, when that can’t be looked up', async () => {
  await show({trust: 'verified', look: async () => { throw new Error('offline') }})
  expect(page.textContent).toContain('Who this is can’t be checked right now')
  expect(page.textContent).not.toContain(VERIFIED)
  expect(buttons()).toEqual(['Check again'])
})

const COMPARE: Comparison = {step: 'compare', emoji: [{symbol: '🐶', name: 'Dog'}], numbers: []}
it.each([['They match', match], ['They don’t match', differ]])('answers for this person, not for one’s own devices: “%s”', async (name, does) => {
  const clock = startTapping()
  await show({now: COMPARE})
  expect(page.textContent).toContain('Don’t compare them in a chat')
  await clock.pass(1000)
  await clock.tap([...page.querySelectorAll('button')].find(({textContent}) => textContent === name)) // `chat.verification` would throw
  expect([start, match, differ, stop].filter(({mock}) => mock.calls.length > 0)).toEqual([does])
})

it('asks only when told to, and calls it off when cancelled or left', async () => {
  const clock = startTapping()
  await show({})
  expect(start).not.toHaveBeenCalled()
  await act(async () => page.querySelector('button')!.click())
  expect([start.mock.calls, stop.mock.calls]).toEqual([[[BEA]], []])
  await show({now: {step: 'waiting', asked: true}})
  stop.mockClear() // for what was drawn anew
  await clock.pass(1000)
  await clock.tap([...page.querySelectorAll('button')].find(({textContent}) => textContent === 'Cancel'))
  expect(stop).toHaveBeenCalledOnce()
  await act(async () => root.unmount())
  expect(stop).toHaveBeenCalledTimes(2)
  root = createRoot(page)
})

it('shows no comparison with somebody else as one with this person', async () => {
  await show({now: {step: 'done'}, personId: '@ann:x'})
  expect(page.querySelector('h3')?.textContent).toBe('Bea')
  await show({now: {step: 'done'}})
  expect(page.querySelector('h3')?.textContent).toBe('Verified')
})

import {act} from 'react'
import {createRoot, type Root} from 'react-dom/client'
import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {AppProvider} from '@/app/context'
import {startTapping} from '@/app/settled.testing'
import type {ChatApi, Comparison} from '@/chat/api'
import {standIn} from '@/chat/chat.testing'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {Comparing} from './Comparing'

let page: HTMLElement
let root: Root
const [again, close, match, differ] = [vi.fn(), vi.fn(), vi.fn(async () => {}), vi.fn(async () => {})]
let clock: ReturnType<typeof startTapping>
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  clock = startTapping()
  page = document.body.appendChild(document.createElement('div'))
  root = createRoot(page)
})
afterEach(async () => {
  await act(async () => root.unmount())
  page.remove()
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})
const show = (now: Comparison, answers?: Pick<ChatApi['verification'], 'match' | 'differ'>, own = {match, differ}) => act(async () => root.render(
  <AppProvider chat={standIn({verification: own})} runtime={resolveFacetRuntimeSync([])}><Comparing now={now} answers={answers} again={again} close={close} waiting="" done="It’s yours" /></AppProvider>))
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

const COMPARE: Comparison = {step: 'compare', emoji: [{symbol: '🐶', name: 'Dog'}, {symbol: '🔒', name: 'Lock'}], numbers: [1111, 2222, 3333]}
it.each<[string, Comparison, string, ReturnType<typeof vi.fn>]>([
  ['the emoji', COMPARE, 'They match', match], ['the emoji', COMPARE, 'They don’t match', differ],
  ['a wait', {step: 'waiting', asked: false}, 'Ask again', again], ['a wait', {step: 'waiting', asked: true}, 'Cancel', close],
  ['the end', {step: 'matched', isSlow: true}, 'Start again', again], ['the end', {step: 'matched', isSlow: false}, 'Cancel', close],
  ['success', {step: 'done'}, 'Done', close], ['a failure', {step: 'ended', why: 'different'}, 'Try again', again], ['a failure', {step: 'ended', why: 'different'}, 'Close', close],
])('does what the button says and nothing else: at %s, %j, “%s”', async (_, now, name, does) => {
  const someoneElse = vi.fn(async () => {})
  await show(now, {match, differ}, {match: someoneElse, differ: someoneElse}) // with another person
  await clock.pass(1000)
  await clock.tap([...page.querySelectorAll('button')].find(({textContent}) => textContent === name))
  expect([match, differ, again, close, someoneElse].filter(each => each.mock.calls.length > 0)).toEqual([does])
})
it.each([['They match', match], ['They don’t match', differ]])('answers for one’s own device unless told otherwise: “%s”', async (name, does) => {
  await show(COMPARE)
  await clock.pass(1000)
  await clock.tap([...page.querySelectorAll('button')].find(({textContent}) => textContent === name))
  expect([match, differ].filter(each => each.mock.calls.length > 0)).toEqual([does])
})

it('shows what to compare, in its order, and says to look at the device itself', async () => {
  await show(COMPARE)
  expect([...page.querySelectorAll('li')].map(({textContent}) => textContent)).toEqual(['🐶Dog', '🔒Lock'])
  expect(page.textContent).toContain('not at a picture of it that somebody sent')
  await show({...COMPARE, emoji: []})
  expect(page.textContent).toContain('1111 2222 3333')
})

it('says “Verified” only of what is, and warns when the emoji differ', async () => {
  const heading = () => page.querySelector('h3')?.textContent
  for (const why of ['declined', 'stopped', 'different', 'failed'] as const) {
    await show({step: 'ended', why})
    expect(heading(), why).toBe('Not verified')
    if (why !== 'failed') expect(page.textContent, why).toMatch(/nothing was verified/i)
  }
  await show({step: 'ended', why: 'different'})
  for (const words of ['Someone may be in between', 'sign out any that you don’t know']) expect(page.textContent).toContain(words)
  await show({step: 'matched', isSlow: false})
  expect(heading()).toBe('Almost done')
  await show({step: 'done'})
  expect([heading(), page.querySelector('[role=status]')?.textContent]).toEqual(['Verified', 'It’s yours'])
})

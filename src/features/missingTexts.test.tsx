import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {afterEach, expect, it, vi} from 'vitest'
import {MissingTexts, type MissingText} from './missingTexts'

const CLOSED: MissingText = {at: 1, agent: 'Browser/1', windows: [], why: 'no key', looked: 12, ms: 30}
const ASLEEP: MissingText = {at: 2, agent: 'Browser/1', windows: [{visible: false, focused: false, frozen: true}], why: 'no key', looked: 8, ms: 1010, later: null}
const FAILED: MissingText = {at: 3, agent: 'Browser/1', windows: [], why: 'error', error: 'NotSupportedError', ms: 9}

afterEach(() => vi.unstubAllGlobals())
const open = async (kept: unknown) => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('caches', {open: async () => ({match: async () => kept && Response.json(kept)})})
  const page = document.createElement('div')
  await act(async () => createRoot(page).render(<MissingTexts />))
  const details = page.querySelector('details')!
  await act(async () => {
    details.open = true
    details.dispatchEvent(new Event('toggle'))
  })
  return page
}

it('says why each had no text, the newest first, and how many had one', async () => {
  const page = await open({since: 1, shown: 41, notes: [CLOSED, ASLEEP, {...ASLEEP, at: 3, later: 2400}, {...FAILED, at: 4}]})
  expect(page.textContent).toMatch(/came with their text since .*: 41/)
  expect([...page.querySelectorAll('li')].map(({textContent}) => textContent)).toEqual([
    expect.stringMatching(/: it couldn’t be read \(NotSupportedError\)Windows: none\. Shown after 9 ms$/),
    expect.stringMatching(/: achat was open, but didn’t have the key in timeWindows: in the background, frozen\. .*\. Could be read after 2\.4\u00A0s$/),
    expect.stringMatching(/ in timeWindows: in the background, frozen\. Looked for the key after 8 ms\. Shown after 1010 ms\. Still not readable 10 seconds later$/),
    expect.stringMatching(/: the key wasn’t on this device yetWindows: none\. Looked for the key after 12 ms\. Shown after 30 ms$/),
  ])
})

it('shows a reason that only another version of achat knows', async () => {
  const page = await open({since: 1, shown: 0, notes: [{...CLOSED, why: 'something new'}]})
  expect(page.querySelector('li')!.textContent).toContain(': something new')
})

it('doesn’t say that achat was closed if the browser didn’t tell', async () => {
  const page = await open({since: 1, shown: 0, notes: [{...CLOSED, windows: undefined}]})
  expect(page.querySelector('li')!.textContent).toContain('Windows: unknown')
})

it('says what became of getting the key', async () => {
  const page = await open({since: 1, shown: 40, filled: 1, notes: [
    {...CLOSED, later: 1900, isFilled: true, fetched: {ms: 1800, isRenewed: true}}, {...CLOSED, at: 2, fetched: {why: 'not renewed', ms: 8000, isRenewed: false}}, {...CLOSED, at: 3, fetched: {why: 'something new', ms: 1, isRenewed: false}},
  ]})
  expect(page.textContent).toMatch(/: 40, and 1 a moment later/)
  expect([...page.querySelectorAll('li')].map(({textContent}) => textContent)).toEqual([
    expect.stringMatching(/: the key wasn’t on this device yetW.*Getting the key: something new, 0\.0\u00A0s$/),
    expect.stringMatching(/: the key wasn’t on this device yetW.*Getting the key: the login couldn’t be renewed, and was left as it was, 8\.0\u00A0s$/),
    expect.stringMatching(/: the text came after 1\.9\u00A0sW.*Getting the key: done, 1\.8\u00A0s, login renewed$/),
  ])
})

it('says whether an achat in the background heard that its login was needed', async () => {
  const page = await open({since: 1, shown: 40, asked: 4, heard: 3, notes: [
    {...ASLEEP, asked: {}}, {...ASLEEP, at: 3, asked: {ms: 12, isBusy: false, hidden: 45_000}},
    {...ASLEEP, at: 4, asked: {ms: 9, isBusy: true, hidden: 1_500_000, frozen: 1_440_000, started: 2150}}, {...ASLEEP, at: 5, asked: {ms: 3000, isBusy: false}},
  ]})
  expect(page.textContent).toMatch(/: 40\. For 4 it would have taken the login of achat in the background, which heard that 3 times/)
  const NEEDED = 'It would have taken achat’s own login\\. achat '
  expect([...page.querySelectorAll('li')].map(({textContent}) => textContent)).toEqual([
    expect.stringMatching(`${NEEDED}heard that after 3000\u00A0ms, on the screen again\\. Still`),
    expect.stringMatching(`${NEEDED}heard that after 9\u00A0ms, in the background for 25\u00A0min, asleep for 24\u00A0min, in the middle of something, had taken 2\\.1\u00A0s to start\\. Still`),
    expect.stringMatching(`${NEEDED}heard that after 12\u00A0ms, in the background for 45\\.0\u00A0s\\. Still`),
    expect.stringMatching(`${NEEDED}didn’t hear that\\. Still`),
  ])
})

it('copies both', async () => {
  const writeText = vi.fn(async () => {})
  vi.stubGlobal('navigator', {clipboard: {writeText}})
  const page = await open({since: 1, shown: 41, notes: [CLOSED]})
  await act(async () => page.querySelector('button')!.click())
  expect(writeText).toHaveBeenCalledWith(expect.stringMatching(/: 41\n.*the key wasn’t on this device yet\. .*\. Browser\/1$/))
})

it('says so when there are none', async () => {
  expect((await open(undefined)).textContent).toMatch(/None yet/)
})

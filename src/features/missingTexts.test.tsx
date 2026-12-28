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

import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {afterEach, expect, it, vi} from 'vitest'
import {LastTaps, type NotedTap} from './notificationTaps'

const DEAD: NotedTap = {
  at: 1, agent: 'Browser/1', windows: [{visible: false, focused: false, frozen: true}], looked: 12,
  tried: [{did: 'focus', ended: 'done', ms: 40}, {did: 'open', ended: 'InvalidAccessError', ms: 1}], up: false, ms: 11_300,
}
const taps: NotedTap[] = [DEAD, {at: 2, agent: 'Browser/1', windows: [], looked: 3, tried: [{did: 'open'}], up: true, ms: 640}, {at: 3, agent: 'Browser/1', windows: [], looked: 3, tried: [{did: 'open'}], up: null}]

afterEach(() => vi.unstubAllGlobals())
const open = async (kept: unknown) => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('keptForNotifications', {make: async () => ({match: async () => kept && Response.json(kept)})})
  const page = document.createElement('div')
  await act(async () => createRoot(page).render(<LastTaps />))
  const details = page.querySelector('details')!
  await act(async () => {
    details.open = true
    details.dispatchEvent(new Event('toggle'))
  })
  return page
}

it('says of each tap whether achat came up, the newest first, and what was tried', async () => {
  const lines = [...(await open(taps)).querySelectorAll('li')].map(({textContent}) => textContent)
  expect(lines).toEqual([
    expect.stringMatching(/: the browser stopped before it was clearWindows after 3 ms: none\. Opening a window: no answer$/),
    expect.stringMatching(/: achat came up after 0\.6\u00A0sWindows after 3 ms: none\. Opening a window: no answer$/),
    expect.stringMatching(/: achat didn’t come upWindows after 12 ms: in the background, frozen\. Bringing up the window: done after 40 ms\. Opening a window: InvalidAccessError after 1 ms$/),
  ])
})

it('doesn’t claim that achat was there when only the browser says so', async () => {
  const page = await open([{...DEAD, windows: [{visible: true, focused: false, frozen: false}], tried: DEAD.tried.slice(0, 1), up: true, ms: 3}])
  expect(page.querySelector('li')!.textContent).toMatch(/the browser said that achat was already on the screenWindows after 12 ms: visible\./)
})

it('says what the page itself said, which can differ from what the browser says', async () => {
  const windows = [{visible: true, focused: false, frozen: false}]
  const lines = [...(await open([
    {...DEAD, windows, tried: [], pages: [{visible: 3, heard: 5}]},
    {...DEAD, windows, tried: [], up: true, pages: [{visible: 3, heard: 5, drawn: 40, there: 41}]},
    {...DEAD, tried: [], up: true, ms: 40, pages: [{visible: 3, heard: 5, drawn: 40, elsewhere: 40, there: 90}]},
    {...DEAD, tried: [], up: true, ms: 40, pages: [{visible: 3, heard: 5, drawn: 40, elsewhere: 40}]},
    {...DEAD, tried: [], up: true, ms: 40, pages: [{visible: 3, heard: 5, drawn: 40, onWay: 40}]},
    {...DEAD, tried: [], pages: [{}, {visible: 4, mayBeOld: true}]},
    {...DEAD, windows, tried: [{did: 'open', ended: 'done', ms: 5}], up: true, ms: 300, pages: [{visible: 3, drawn: 290, heard: 280}]},
  ])).querySelectorAll('li')].map(({textContent}) => textContent)
  expect(lines).toEqual([
    expect.stringMatching(/: achat came up after 0\.3\u00A0s/),
    expect.stringMatching(/achat didn’t come up.*Not visible for the browser, and the page didn’t answer\. Visible for the browser after 4 ms, and the page was an older one or still starting$/),
    expect.stringMatching(/: achat came up after 0\.0\u00A0s, but couldn’t show the right chat/),
    expect.stringMatching(/: achat came up after 0\.0\u00A0s, but not in the right chat.* had drawn after 40 ms, at first in another chat$/),
    expect.stringMatching(/: achat came up after 0\.0\u00A0s, in the right chat.* had drawn after 40 ms, at first in another chat, in the right chat after 90 ms$/),
    expect.stringMatching(/: achat was on the screen, in the right chat.*and the page answered after 5 ms and had drawn after 40 ms, in the right chat after 41 ms$/),
    expect.stringMatching(/: achat didn’t come up.*and the page answered after 5 ms and drew nothing$/),
  ])
})

it('copies them with the browser’s version', async () => {
  const writeText = vi.fn(async () => {})
  vi.stubGlobal('navigator', {clipboard: {writeText}})
  const page = await open([DEAD])
  await act(async () => page.querySelector('button')!.click())
  expect(writeText).toHaveBeenCalledWith(expect.stringMatching(/achat didn’t come up\. .*\. Browser\/1$/))
  expect(page.querySelector('button')!.textContent).toBe('Copied')
})

it('says so when there are none', async () => {
  expect((await open(undefined)).textContent).toMatch(/None yet/)
})

import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {afterEach, expect, it, vi} from 'vitest'
import {LastPushes} from './lastPushes'

afterEach(() => vi.unstubAllGlobals())

it('says how late each message was announced here, and whether it was shown', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('keptForNotifications', {make: async () => ({match: async () => Response.json([{at: 1, agent: 'Browser/1', late: 61_000}, {at: 2, agent: 'Browser/1', late: 240, shown: 1180}, {at: 3, agent: 'Browser/1', shown: 90}])})})
  const page = document.createElement('div')
  await act(async () => createRoot(page).render(<LastPushes />))
  const details = page.querySelector('details')!
  await act(async () => {
    details.open = true
    details.dispatchEvent(new Event('toggle'))
  })
  expect([...page.querySelectorAll('li')].map(({textContent}) => textContent)).toEqual([
    expect.stringMatching(/: came, shown after 0\.1\u00A0s$/), expect.stringMatching(/: came 0\.2\u00A0s after it was sent, shown after 1\.2\u00A0s$/), expect.stringMatching(/: came 61\.0\u00A0s after it was sent, and wasn’t shown$/),
  ])
})

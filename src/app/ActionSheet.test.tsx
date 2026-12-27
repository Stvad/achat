import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {ActionList} from './ActionSheet'

beforeEach(() => void vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true))
afterEach(() => void vi.unstubAllGlobals())

it('is done after an action that worked, and says why one didn’t', async () => {
  const done = vi.fn()
  const run = vi.fn(async () => {}).mockRejectedValueOnce(new Error('No connection'))
  const page = document.createElement('div')
  const root = createRoot(page)
  await act(async () => root.render(<ActionList actions={[{id: 'ban', label: 'Ban', destructive: true, run}, {id: 'write', label: 'Write', run}]} onDone={done} />))
  const [first, last] = page.querySelectorAll('button')
  expect([first.textContent, last.textContent]).toEqual(['Write', 'Ban'])
  await act(async () => last.click())
  expect([page.querySelector('[role=alert]')?.textContent, done.mock.calls.length]).toEqual(['No connection', 0])
  await act(async () => last.click())
  expect([page.querySelector('[role=alert]'), done.mock.calls.length]).toEqual([null, 1])
  await act(async () => root.unmount())
})

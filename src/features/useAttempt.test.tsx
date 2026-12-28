import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {afterEach, expect, it, vi} from 'vitest'
import {useAttempt} from './useAttempt'

afterEach(() => void vi.unstubAllGlobals())

it.each([[new Error('No connection'), 'No connection'], [new Error(''), 'It didn’t work.'], [undefined, 'It didn’t work.'], [null, 'It didn’t work.']])('has words for %s', async (thrown, words) => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const page = document.createElement('div')
  const root = createRoot(page)
  const Trying = () => {
    const {error, attempt} = useAttempt()
    return <button onClick={() => void attempt(() => Promise.reject(thrown))}>{error}</button>
  }
  await act(async () => root.render(<Trying />))
  await act(async () => page.querySelector('button')!.click())
  expect(page.textContent).toBe(words)
  await act(async () => root.unmount())
})

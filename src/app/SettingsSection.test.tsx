import {act, useState} from 'react'
import {createRoot} from 'react-dom/client'
import {afterEach, expect, it, vi} from 'vitest'
import {SettingsSection} from './SettingsSection'

afterEach(() => {
  document.body.replaceChildren()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

it('a section that comes late waits for the end of a tap, which it would take away from what’s below', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.useFakeTimers()
  let arrive!: (there: boolean) => void
  const Late = () => {
    const [there, setThere] = useState(false)
    arrive = setThere
    return there && <SettingsSection title="Your devices">This one</SettingsSection>
  }
  const root = createRoot(document.body.appendChild(document.createElement('div')))
  await act(async () => root.render(<><Late /><SettingsSection title="Account"><button>Sign out</button></SettingsSection></>))
  const button = document.querySelector('button')!
  const happen = (type: string) => act(async () => void button.dispatchEvent(new Event(type, {bubbles: true})))
  const titles = () => [...document.querySelectorAll('h3')].map(({textContent}) => textContent)

  await happen('pointerdown')
  await act(async () => arrive(true))
  expect(titles()).toEqual(['Account'])
  await happen('pointerup')
  await happen('click')
  await act(() => vi.advanceTimersByTimeAsync(0))
  expect(titles()).toEqual(['Your devices', 'Account'])

  await happen('pointerdown')
  expect(titles(), 'nothing goes away for a tap').toEqual(['Your devices', 'Account'])
  await act(async () => root.unmount())
})

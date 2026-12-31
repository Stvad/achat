import {afterEach, beforeAll, expect, it, vi} from 'vitest'
import {watchPage} from './browser/timeline.mjs'

const notes = []
beforeAll(() => {
  window.noteForTimeline = (text, at) => void notes.push([text, at])
  watchPage()
})
afterEach(() => {
  vi.useRealTimers()
  document.body.replaceChildren()
  notes.length = 0
})

it('notes what comes on the screen and goes, and what is pressed', async () => {
  const button = Object.assign(document.createElement('button'), {textContent: 'Send\n it', className: 'primary large'})
  document.body.append(button)
  await vi.waitFor(() => expect(notes.at(-1)?.[0]).toMatch(/on the screen: \+ “Send it”/))
  button.click()
  expect(notes.at(-1)[0]).toBe('click  button.primary “Send it”')
  button.firstChild.data = 'Sent'
  await vi.waitFor(() => expect(notes.at(-1)[0]).toMatch(/on the screen: \+ “Sent”/))
  button.remove()
  await vi.waitFor(() => expect(notes.at(-1)[0]).toMatch(/on the screen: {2}− “Sent”/))
})

it('goes by the real time, also when a scenario has set another', () => {
  const real = Date.now()
  vi.useFakeTimers({now: real + 3_600_000, toFake: ['Date', 'performance']})
  document.body.click()
  expect(notes.at(-1)[1] - real).toBeLessThan(5000)
})

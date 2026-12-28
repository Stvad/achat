// @vitest-environment node
// Taps on notifications in any browser this can meet: with any windows, whatever each call does, one call for a tap or any number.
import fc from 'fast-check'
import {expect, vi} from 'vitest'
import {fuzz} from '../src/fuzz.testing.ts'
import {tapDevice} from './tapDevice.mjs'

const focus = fc.constantFrom('works', 'lies', 'hangs', 'gone')

fuzz('a notification goes only when achat is on the screen, and two taps are enough wherever a new window opens', 300, fc.asyncProperty(
  fc.record({
    windows: fc.array(fc.record({focus, visibilityState: fc.constantFrom('hidden', 'hidden', 'visible'), url: fc.constantFrom('https://achat.example/', 'https://achat.example/?safe#/', 'https://achat.example/merge/')}), {maxLength: 3}),
    opens: fc.constantFrom('works', 'silently', 'fails', 'hangs'), isStrict: fc.boolean(), looks: fc.constantFrom(0, 50, 150, 400, 3000), takes: fc.constantFrom(0, 300, 800),
  }),
  fc.array(fc.record({wait: fc.constantFrom(50, 300, 20_000), leaves: fc.boolean()}), {minLength: 1, maxLength: 6}),
  async (browser, taps) => {
    vi.useFakeTimers()
    try {
      const isAchat = ({url}) => new URL(url).pathname === '/'
      const device = tapDevice(browser)
      const isSeen = () => device.there.some(one => isAchat(one) && one.visibilityState === 'visible')
      let missed = 0
      for (const {wait, leaves} of [...taps, {wait: 20_000}, {wait: 20_000}]) {
        const isGone = await device.tap({wait})
        if (isGone) expect(isSeen(), 'the notification went').toBe(true)
        if (wait < 20_000) continue
        // While the browser doesn't say which windows there are, nobody can tell whether achat came up.
        if (browser.looks < 3000) expect(isGone, 'achat is there').toBe(isSeen())
        missed = isSeen() ? 0 : missed + 1
        if (browser.opens === 'works' || browser.opens === 'silently') expect(missed, 'taps in a row without anything').toBeLessThan(2)
        if (browser.looks < 3000 && browser.windows.some(isAchat) && browser.windows.every(({focus}) => focus === 'works')) expect(device.opened, 'the window that was there works').toEqual([])
        if (browser.looks < 3000 && !browser.windows.some(isAchat)) expect(['fails', 'hangs'].includes(browser.opens) || device.opened.length === 1, 'the one that opened works').toBe(true)
        if (leaves) device.there.forEach(one => { one.visibilityState = 'hidden' })
      }
    } finally {
      vi.useRealTimers()
    }
  }))

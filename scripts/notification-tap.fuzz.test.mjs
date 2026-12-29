// @vitest-environment node
// Taps on notifications in any browser this can meet: with any windows, whatever each call does, one call for a tap or any number.
import fc from 'fast-check'
import {expect, vi} from 'vitest'
import {fuzz} from '../src/fuzz.testing.ts'
import {tapDevice} from './tapDevice.mjs'

const focus = fc.constantFrom('works', 'lies', 'pretends', 'hangs', 'gone')
/** Of an older page nobody can know that. */
const noOldPretender = one => (one.page === 'old' ? {...one, pretends: false, focus: one.focus === 'pretends' ? 'lies' : one.focus} : one)

fuzz('a notification goes only when achat is on the screen, and two taps are enough wherever a new window opens', 300, fc.asyncProperty(
  fc.record({
    windows: fc.array(fc.record({focus, page: fc.constantFrom('answers', 'sleeps', 'old'), wakes: fc.constantFrom(20, 300, 2000), pretends: fc.boolean(), visibilityState: fc.constantFrom('hidden', 'hidden', 'visible'), url: fc.constantFrom('https://achat.example/', 'https://achat.example/?safe#/', 'https://achat.example/merge/')}).map(noOldPretender), {maxLength: 3}),
    opens: fc.constantFrom('works', 'silently', 'reuses', 'fails', 'hangs'), isStrict: fc.boolean(), looks: fc.constantFrom(0, 50, 150, 400, 3000), takes: fc.constantFrom(0, 300, 800, 3000, 6000),
  }),
  fc.array(fc.record({wait: fc.constantFrom(50, 300, 4000, 20_000), leaves: fc.boolean()}), {minLength: 1, maxLength: 6}),
  async (browser, taps) => {
    vi.useFakeTimers()
    try {
      const isAchat = ({url}) => new URL(url).pathname === '/'
      const device = tapDevice(browser)
      const isSeen = () => device.there.some(one => isAchat(one) && one.visibilityState === 'visible' && !one.pretends)
      let [missed, lost] = [0, 0]
      // An older page that's there isn't believed as long as another one, which could answer, says nothing.
      const isMixed = ['old', 'sleeps'].every(page => browser.windows.some(one => isAchat(one) && one.page === page))
      const [opensOne, isQuick] = [!['fails', 'hangs'].includes(browser.opens), browser.looks < 3000 && browser.takes < 1000 && browser.windows.every(({wakes}) => wakes < 1000)]
      for (const {wait, leaves} of [...taps, {wait: 20_000}, {wait: 20_000}]) {
        const isGone = await device.tap({wait})
        if (isGone) expect(isSeen(), 'the notification went').toBe(true)
        if (wait < 20_000) continue
        // While the browser doesn't say which windows there are, nobody can tell whether achat came up. A tap that was refused gives up
        // before a slow window of the tap before it is there. Then its notification stays, though it needn't.
        if (isQuick && !isMixed) expect(isGone, 'achat is there').toBe(isSeen())
        missed = isSeen() ? 0 : missed + 1
        lost += isSeen() ? 0 : 1
        if (opensOne && browser.looks < 3000 && browser.windows.every(({focus}) => focus !== 'works')) expect(lost, 'taps lost before it knows that the window doesn’t come up').toBeLessThan(2)
        if (opensOne) expect(missed, 'taps in a row without anything').toBeLessThan(2)
        if (isQuick && !isMixed && browser.windows.some(isAchat) && browser.windows.every(({focus}) => focus === 'works')) expect(device.opened, 'the window that was there works').toEqual([])
        if (isQuick && !browser.windows.some(isAchat)) expect(!opensOne || device.opened.length === 1, 'the one that opened works').toBe(true)
        if (leaves) device.there.forEach(one => { one.visibilityState = 'hidden' })
      }
    } finally {
      vi.useRealTimers()
    }
  }))

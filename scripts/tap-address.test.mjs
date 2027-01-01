import {beforeEach, afterEach, expect, it, vi} from 'vitest'
import {tappedHref} from '../src/app/route.ts'
import {tapDevice} from './tapDevice.mjs'

beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

// Or the page would take a tap that opened it for one that it has missed, and go there a second time (src/app/taps.ts).
it('a window that a tap opens begins with the address that its page makes of the same tap', async () => {
  const [roomId, arrived, eventId] = ['!a/b:x', '$e/1', '$m/1']
  for (const action of ['', 'reply']) {
    for (const data of [{roomId}, {roomId, arrived}, {roomId, arrived, threadId: null}, {roomId, arrived, threadId: '$t/1'}, {roomId, eventId, arrived}, {roomId, eventId}]) {
      const [closed, open] = [tapDevice({}), tapDevice({windows: [{}]})]
      await closed.tap({data, action})
      await open.tap({data, action})
      expect(closed.opened, JSON.stringify({action, data})).toEqual([`/${tappedHref(open.told[0].message)}`])
    }
  }
})

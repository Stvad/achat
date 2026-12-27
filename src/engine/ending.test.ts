import {expect, it, vi} from 'vitest'
import {endWithSignal} from './ending'

// That WebKit needs it shows only in `scripts/browser/from-chat-to-chat.scenario.mjs`.

const sent = (...given: Parameters<typeof fetch>) => {
  const send = vi.fn<typeof fetch>(async () => new Response())
  void endWithSignal(send)(...given)
  return send.mock.calls[0]
}

it('gives the signal of a request to the network itself, with whatever else is asked', () => {
  const request = new Request('https://x.org/', {signal: new AbortController().signal})
  expect(sent(request)).toEqual([request, {signal: request.signal}])
  expect(sent(request, {keepalive: true})[1]).toEqual({keepalive: true, signal: request.signal})
})

it('leaves alone what brings its own, or none', () => {
  const {signal} = new AbortController()
  expect(sent(new Request('https://x.org/'), {signal})[1]!.signal).toBe(signal)
  expect(sent('https://x.org/', {method: 'POST'})).toEqual(['https://x.org/', {method: 'POST'}])
})

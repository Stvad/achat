// public/start.js where the browser tests can't take it: an answer that breaks off. The rest is in half-deployed.scenario.mjs.
import {readFileSync} from 'node:fs'
import {expect, it, vi} from 'vitest'

const brokenOff = () => new Response(new ReadableStream({start: body => body.error(new TypeError('cut'))}))

it('still offers to try again when the newest page keeps breaking off while it’s read', async () => {
  document.body.innerHTML = '<div id="root"></div>'
  sessionStorage.clear()
  const fetch = vi.fn(async () => brokenOff())
  new Function('fetch', 'setTimeout', readFileSync('public/start.js', 'utf8'))(fetch, act => queueMicrotask(act))
  if (document.readyState !== 'complete') dispatchEvent(new Event('load'))
  await vi.waitFor(() => expect(document.querySelector('button')?.textContent).toBe('Try again'))
  expect(fetch).toHaveBeenCalledTimes(10)
})

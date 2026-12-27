import {expect, it, vi} from 'vitest'
import {watchDeletions} from './refusedDeletions'

const put = async (status: number, answer = '{"errcode":"M_FORBIDDEN"}', path = 'redact/%24x/txn1') => {
  const refused = vi.fn()
  const response = await watchDeletions(async () => new Response(answer, {status}), refused)(`https://x.org/_matrix/client/v3/rooms/!r%3Ax/${path}`, {method: 'PUT', body: '{}'})
  expect(await response.text(), 'the engine gets the answer as it is').toBe(answer)
  return refused.mock.calls
}

it.each([400, 403, 404])('says which message the server wouldn’t delete after %i', async status => {
  expect(await put(status)).toEqual([['$x']])
})

it('says so, too, when something else answers in place of the server, because the engine gives up then', async () => {
  expect(await put(200, '<!doctype html>')).toEqual([['$x']])
})

it.each([401, 429, 500, 502])('says nothing after %i, because the engine tries again', async status => {
  expect(await put(status)).toEqual([])
})

it('says nothing about what was deleted, or about anything else', async () => {
  expect(await put(200, '{"event_id":"$deletion"}')).toEqual([])
  expect(await put(403, undefined, 'send/m.room.message/txn1')).toEqual([])
})

it('passes on that it broke off, and says nothing', async () => {
  const cutOff = new ReadableStream({start: controller => controller.error(new TypeError('Failed to fetch'))})
  for (const send of [async () => { throw new TypeError('Failed to fetch') }, async () => new Response(cutOff, {status: 403})]) {
    const refused = vi.fn()
    await expect(watchDeletions(send, refused)('https://x.org/_matrix/client/v3/rooms/!r/redact/$x/t', {method: 'PUT'})).rejects.toThrow('Failed')
    expect(refused).not.toHaveBeenCalled()
  }
})

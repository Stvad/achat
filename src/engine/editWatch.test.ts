import {expect, it, vi} from 'vitest'
import {watchEdits, type EditAnswer} from './editWatch'

const EDIT = {'m.relates_to': {rel_type: 'm.replace', event_id: '$x'}}
const url = (path = 'send/m.room.encrypted/txn%2F1') => `https://x.org/_matrix/client/v3/rooms/!r%3Ax/${path}`
const put = async (status: number, {body = EDIT as unknown, path = undefined as string | undefined, asRequest = false} = {}) => {
  const answers: EditAnswer[] = []
  const seen = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    expect(await new Request(input, init).text(), 'what the engine sends stays as it is').toBe(JSON.stringify(body))
    return new Response('{"event_id":"$e"}', {status})
  })
  const init = {method: 'PUT', body: JSON.stringify(body)}
  const watched = watchEdits(seen, answer => answers.push(answer))
  const response = await (asRequest ? watched(new Request(url(path), init)) : watched(url(path), init))
  expect(await response.text(), 'and so does the answer').toBe('{"event_id":"$e"}')
  await new Promise(resolve => setTimeout(resolve, 5))
  return answers
}

it.each([[200, true], [403, false], [400, false], [413, false]])('tells what became of an edit, after %i', async (status, accepted) => {
  for (const asRequest of [false, true]) expect(await put(status, {asRequest})).toEqual([{roomId: '!r:x', messageId: '$x', transactionId: 'txn/1', accepted}])
})

it.each([401, 408, 429, 500, 502])('says nothing after %i, because the engine tries again', async status => {
  expect(await put(status)).toEqual([])
})

it('says nothing about anything else', async () => {
  for (const body of [{}, null, 'x', {'m.relates_to': null}, {'m.relates_to': {rel_type: 'm.thread', event_id: '$x'}}, {'m.relates_to': {rel_type: 'm.replace', event_id: 3}}]) expect(await put(200, {body})).toEqual([])
  expect(await put(200, {path: 'state/m.room.name'})).toEqual([])
})

it('tells it also when the engine ends the request before all of the answer is read here', async () => {
  const tell = vi.fn()
  const cutOff = new ReadableStream({start: controller => controller.error(new DOMException('Aborted', 'AbortError'))})
  await watchEdits(async () => new Response(cutOff), tell)(url(), {method: 'PUT', body: JSON.stringify(EDIT)})
  await vi.waitFor(() => expect(tell).toHaveBeenCalledWith(expect.objectContaining({accepted: true})))
})

it('passes on that there’s no connection', async () => {
  const tell = vi.fn()
  await expect(watchEdits(async () => { throw new TypeError('Failed to fetch') }, tell)(url(), {method: 'PUT', body: JSON.stringify(EDIT)})).rejects.toThrow('Failed')
  expect(tell).not.toHaveBeenCalled()
})

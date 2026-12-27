import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {watchEdits, type EditNews} from './editWatch'

const EDIT = {'m.relates_to': {rel_type: 'm.replace', event_id: '$x'}}
const TAKEN = '{"event_id":"$e"}'
const url = (path = 'send/m.room.encrypted/txn%2F1') => `https://x.org/_matrix/client/v3/rooms/!r%3Ax/${path}`
const put = async (answer: Response, {body = EDIT as unknown, path = undefined as string | undefined, asRequest = false} = {}) => {
  const news: EditNews[] = []
  const send = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    expect(await new Request(input, init).text(), 'what the engine sends stays as it is').toBe(JSON.stringify(body))
    return answer
  })
  const init = {method: 'PUT', body: JSON.stringify(body)}
  const watched = watchEdits(send, each => news.push(each))
  const response = await (asRequest ? watched(new Request(url(path), init)) : watched(url(path), init))
  return {news, response, send}
}
const fates = async (answer: Response, more?: Parameters<typeof put>[1]) => {
  const {news} = await put(answer, more)
  await vi.advanceTimersByTimeAsync(1000)
  return news.map(({fate}) => fate)
}
beforeEach(() => void vi.useFakeTimers({toFake: ['setTimeout', 'clearTimeout']}))
afterEach(() => void vi.useRealTimers())

it('tells of an edit, and what became of it, and leaves the answer as it is', async () => {
  for (const asRequest of [false, true]) {
    const {news, response} = await put(new Response(TAKEN), {asRequest})
    expect(await response.text()).toBe(TAKEN)
    await vi.advanceTimersByTimeAsync(1000)
    const edit = {roomId: '!r:x', messageId: '$x', transactionId: 'txn/1'}
    expect(news).toEqual([{...edit, fate: 'sending'}, {...edit, fate: 'accepted'}])
  }
})

it.each([400, 403, 404, 413, 501, 521, 530])('says that it was refused after %i', async status => {
  expect(await fates(new Response('{"errcode":"M_X"}', {status}))).toEqual(['sending', 'refused'])
})

it.each([401, 408, 429, 500, 502, 503, 504, 507, 520])('waits for the next try after %i', async status => {
  expect(await fates(new Response('{}', {status}))).toEqual(['sending'])
})

it('doesn’t take the page of a proxy for the server’s word', async () => {
  for (const page of ['<!doctype html>', 'null', '{}']) expect(await fates(new Response(page))).toEqual(['sending', 'refused'])
})

it('says nothing about anything else', async () => {
  for (const body of [{}, null, 'x', {'m.relates_to': null}, {'m.relates_to': {rel_type: 'm.thread', event_id: '$x'}}, {'m.relates_to': {rel_type: 'm.replace', event_id: 3}}]) expect(await fates(new Response(TAKEN), {body})).toEqual([])
  expect(await fates(new Response(TAKEN), {path: 'state/m.room.name'})).toEqual([])
})

it('waits until the engine has read the answer, which then ends the request', async () => {
  const tell = vi.fn()
  const ending = new AbortController()
  await watchEdits(async () => new Response(TAKEN), tell)(url(), {method: 'PUT', body: JSON.stringify(EDIT), signal: ending.signal})
  await vi.advanceTimersByTimeAsync(500)
  expect(tell).toHaveBeenCalledOnce()
  ending.abort()
  expect(tell, 'the engine is still at it').toHaveBeenCalledOnce()
  await vi.advanceTimersByTimeAsync(0)
  expect(tell).toHaveBeenLastCalledWith(expect.objectContaining({fate: 'accepted'}))
})

it('passes on that it broke off, before the answer or in the middle of it, and says nothing about its fate', async () => {
  const cutOff = new ReadableStream({start: controller => controller.error(new TypeError('Failed to fetch'))})
  for (const send of [async () => { throw new TypeError('Failed to fetch') }, async () => new Response(cutOff)]) {
    const tell = vi.fn()
    await expect(watchEdits(send, tell)(url(), {method: 'PUT', body: JSON.stringify(EDIT)})).rejects.toThrow('Failed')
    await vi.advanceTimersByTimeAsync(1000)
    expect(tell.mock.calls).toEqual([[expect.objectContaining({fate: 'sending'})]])
  }
})

it('copes with an address that can’t be decoded', async () => {
  const tell = vi.fn()
  await watchEdits(async () => new Response(TAKEN), tell)('https://x.org/_matrix/client/v3/rooms/!a%zz:x/send/m.room.message/t', {method: 'PUT', body: JSON.stringify(EDIT)})
  expect(tell).toHaveBeenCalledWith(expect.objectContaining({roomId: '!a%zz:x'}))
})

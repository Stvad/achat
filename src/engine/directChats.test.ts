import {expect, it, vi} from 'vitest'
import {addToDirectChats} from './directChats'

const LIST = 'https://x.org/_matrix/client/v3/user/%40me%3Ax/account_data/m.direct'
type Answer = () => Response | Promise<Response>
/** The server with its list, and what the engine is told when it sends one of its own. */
const write = async (there: Answer, body: unknown, {url = LIST, asRequest = true} = {}) => {
  const asked: {method: string; body: string; token: string | null; url: string}[] = []
  const send = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init)
    asked.push({method: request.method, body: await request.text(), token: request.headers.get('authorization'), url: request.url})
    return request.method === 'GET' ? there() : Response.json({})
  })
  const options = {method: 'PUT', body: typeof body === 'string' ? body : JSON.stringify(body), headers: {authorization: 'Bearer t', 'content-type': 'application/json'}}
  const answer = await (asRequest ? addToDirectChats(send)(new Request(url, options)) : addToDirectChats(send)(url, options))
  return {answer, asked, sent: asked.filter(({method}) => method === 'PUT').map(({body}) => JSON.parse(body) as unknown)}
}
const has = (list: unknown): Answer => () => Response.json(list)

it.each([true, false])('adds to what the server has, whatever the engine doesn’t know of (as a request: %s)', async asRequest => {
  const {answer, asked, sent} = await write(has({'@ann:x': ['!new:x'], '@bot:x': ['!a:x']}), {'@bot:x': ['!old:x', '!b:x'], '@cid:x': ['!c:x']}, {asRequest})
  expect(sent).toEqual([{'@ann:x': ['!new:x'], '@bot:x': ['!a:x', '!old:x', '!b:x'], '@cid:x': ['!c:x']}])
  expect(asked.map(({method, token, url}) => [method, token, url])).toEqual([['GET', 'Bearer t', LIST], ['PUT', 'Bearer t', LIST]])
  expect(answer.ok).toBe(true)
})

it('makes the list if there’s none', async () => {
  const none = () => Response.json({errcode: 'M_NOT_FOUND', error: 'No'}, {status: 404})
  expect((await write(none, {'@bot:x': ['!a:x']})).sent).toEqual([{'@bot:x': ['!a:x']}])
})

it.each([
  ['the server is busy', () => Response.json({errcode: 'M_LIMIT_EXCEEDED', retry_after_ms: 5}, {status: 429}), 429],
  ['the sign-in has to be renewed', () => Response.json({errcode: 'M_UNKNOWN_TOKEN'}, {status: 401}), 401],
  ['something else says that there’s nothing', () => new Response('<!doctype html>', {status: 404}), 404],
  ['something else answers', () => new Response('<!doctype html>'), 502],
  ['the answer is no list', has(['!a:x']), 502],
])('writes nothing if %s, and tells the engine', async (_, there, status) => {
  const {answer, sent} = await write(there, {'@bot:x': ['!a:x']})
  expect([sent, answer.status]).toEqual([[], status])
  expect(answer.url, 'the engine crashes without an address').not.toBeUndefined()
})

it('writes nothing without a connection', async () => {
  const send = vi.fn(async () => { throw new TypeError('Failed to fetch') })
  await expect(addToDirectChats(send)(LIST, {method: 'PUT', body: '{}'})).rejects.toThrow('Failed')
  expect(send).toHaveBeenCalledOnce()
})

it('keeps what other apps wrote there that isn’t a list, unless there’s one to add', async () => {
  expect((await write(has({'@ann:x': 7, '@bot:x': null}), {'@bot:x': ['!a:x']})).sent).toEqual([{'@ann:x': 7, '@bot:x': ['!a:x']}])
})

it.each([
  ['another entry', {url: 'https://x.org/_matrix/client/v3/user/%40me%3Ax/account_data/m.direct.more'}, 'PUT'],
  ['one of a room', {url: 'https://x.org/_matrix/client/v3/user/%40me%3Ax/rooms/!r%3Ax/account_data/m.direct'}, 'PUT'],
])('leaves %s alone', async (_, options) => {
  const {asked} = await write(has({}), {some: 'thing'}, options)
  expect(asked).toMatchObject([{method: 'PUT', body: '{"some":"thing"}'}])
})

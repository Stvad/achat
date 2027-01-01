// @vitest-environment node
// (a request can be read only once there, as in browsers)
import {expect, it, vi} from 'vitest'
import {answerFromNewest} from './recoveryKeyAsks'

const ADDRESS = 'https://hs.example/_matrix/client/v3/user/@me:x/account_data/m.secret_storage.default_key'
type Says = [body: object, status: number]
const [NEVER, NONE, OLD, NEW]: Says[] = [[{errcode: 'M_NOT_FOUND'}, 404], [{}, 200], [{key: 'old'}, 200], [{key: 'new'}, 200]]

/** Each request waits until the test answers it. */
const setUp = () => {
  const answers: ((answer: Response) => void)[] = []
  const send = vi.fn<typeof fetch>(() => new Promise(resolve => { answers.push(resolve) }))
  const ask = answerFromNewest(send)
  const read = async (asked: Promise<Response>) => {
    const answer = await asked
    return [await answer.json(), answer.status]
  }
  return {send, ask, query: () => read(ask(new Request(ADDRESS))), answer: (i: number, [body, status]: Says) => answers[i]!(Response.json(body, {status})), answers}
}

it.each<[what: string, older: Says, newer: Says]>([
  ['there never was one, but one was made meanwhile', NEVER!, NEW!],
  ['there’s none any more, but one was made meanwhile', NONE!, NEW!],
  ['there is one, but it was taken away meanwhile', OLD!, NONE!],
  ['there never was one, as the newest does', NEVER!, NEVER!],
])('gives the newest answer in place of a late one that says that %s, and asks nothing again', async (_, older, newer) => {
  const {send, query, answer} = setUp()
  const [first, second, third] = [query(), query(), query()]
  answer(2, newer)
  expect(await third).toEqual(newer)
  answer(0, older)
  answer(1, older)
  expect(await Promise.all([first, second])).toEqual([newer, newer])
  expect(send).toHaveBeenCalledTimes(3)
})

it('takes each answer as it is if they come in the order of asking, and goes by the last', async () => {
  const {query, answer} = setUp()
  const [first, second, late, third] = [query(), query(), query(), query()]
  answer(0, NONE!)
  expect(await first).toEqual(NONE)
  answer(1, NEW!)
  expect(await second).toEqual(NEW)
  answer(3, NONE!)
  expect(await third).toEqual(NONE)
  answer(2, NEW!)
  expect(await late).toEqual(NONE)
})

it('gives each answer an address, or the engine crashes', async () => {
  const {ask, answer} = setUp()
  const [first, second] = [ask(new Request(ADDRESS)), ask(ADDRESS)]
  answer(1, NEW!)
  await second
  answer(0, NONE!)
  expect((await first).url).toBe(ADDRESS)
})

/** What's no answer of the server, or none about this. */
const BROKEN: [what: string, answer: () => Response][] = [
  ['failed', () => Response.json({}, {status: 500})],
  ['was refused', () => Response.json({errcode: 'M_UNKNOWN_TOKEN'}, {status: 401})],
  ['is cut off', () => new Response(new ReadableStream({start: body => body.error(new TypeError('cut off'))}))],
  ['is a page of the network', () => new Response('<h1>Welcome to our hotel</h1>')],
  ['is a network’s “not found”', () => new Response('<h1>Not found</h1>', {status: 404})],
  ['is empty', () => new Response(null, {status: 204})],
]
it.each(BROKEN)('doesn’t go by one that %s, and hands that on as it is', async (_, broken) => {
  const {ask, query, answer, answers} = setUp()
  const [first, second] = [query(), ask(ADDRESS)]
  const given = broken()
  answers[1]!(given)
  expect(await second).toBe(given)
  answer(0, OLD!)
  expect(await first).toEqual(OLD)
})

it.each(BROKEN)('hands on a late one that %s, which the engine has to hear of', async (_, broken) => {
  const {ask, query, answer, answers} = setUp()
  const [first, second] = [ask(ADDRESS), query()]
  answer(1, NEW!)
  await second
  const given = broken()
  answers[0]!(given)
  expect(await first).toBe(given)
})

it('leaves everything else alone, also what stores a recovery key', async () => {
  const {ask, query, answers, answer} = setUp()
  const others = [ask(ADDRESS, {method: 'PUT', body: '{"key":"new"}'}), ask(new Request(ADDRESS, {method: 'PUT', body: '{"key":"new"}'})), ask(ADDRESS.replace('default_key', 'key.new'))]
  const asked = query()
  answer(3, NEW!)
  await asked
  const given = others.map(() => Response.json({}))
  given.forEach((one, i) => answers[i]!(one))
  for (const [i, other] of others.entries()) expect(await other).toBe(given[i])
})

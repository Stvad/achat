import {expect, it, vi} from 'vitest'
import {isMediaThere} from './mediaThere'

const LOGIN = {homeserver: 'https://one.example', token: 't', userId: '@me:x'}
const ask = (answers: (Response | Error)[], login: object = LOGIN) => {
  const send = vi.fn(async () => {
    const answer = answers.shift()!
    if (answer instanceof Error) throw answer
    return answer
  })
  return {send, answer: isMediaThere('mxc://two.example/abc', async () => login as never, send as unknown as typeof fetch)}
}
const gone = (errcode: string | null) => [new Response(null, {status: 404}), errcode === null ? new Response('<html>', {status: 404}) : Response.json({errcode}, {status: 404})]

it('asks without fetching the file', async () => {
  const {send, answer} = ask([new Response(null)])
  expect(await answer).toBe(true)
  expect(send).toHaveBeenCalledExactlyOnceWith('https://one.example/_matrix/client/v1/media/download/two.example/abc?timeout_ms=0', expect.objectContaining({method: 'HEAD', headers: {Authorization: 'Bearer t'}}))
})

it('takes only the server’s own word for it that a file is gone', async () => {
  expect(await ask(gone('M_NOT_FOUND')).answer).toBe(false)
  for (const answers of [gone(null), gone('M_UNRECOGNIZED'), [new Response(null, {status: 401})], [new Response(null, {status: 502})], [new TypeError('Failed to fetch')]]) expect(await ask(answers).answer).toBeNull()
  expect(await ask([], {why: 'signed out'}).answer).toBeNull()
})

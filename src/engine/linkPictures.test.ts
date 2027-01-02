import {expect, it, vi} from 'vitest'
import {answerForLinkPictures} from './linkPictures'

const SERVER = 'https://one.example/_matrix'
const download = (address: string, way = 'client/v1/media/download') => `${SERVER}/${way}/${address.slice('mxc://'.length)}?timeout_ms=1`
const PICTURE = new Uint8Array([1, 2, 3])
const upload = (bytes: number) => new Request(`${SERVER}/media/v3/upload`, {method: 'POST', body: new Uint8Array(bytes)})

const start = async () => {
  const answers: PromiseWithResolvers<Response>[] = []
  const send = vi.fn<typeof fetch>(() => {
    const answer = Promise.withResolvers<Response>()
    answers.push(answer)
    return answer.promise
  })
  const {fetch, lend} = answerForLinkPictures(send)
  const ended = vi.fn()
  let address = ''
  /** As the engine does it: the call is over before it has asked for the picture. */
  const lent = lend(PICTURE, async given => { address = given })
  lent.then(ended, ended)
  await vi.waitFor(() => expect(address).not.toBe(''))
  return {fetch, send, answers, lent, ended, address: () => address}
}

it('gives the engine the picture, and its address once that’s on the server', async () => {
  const {fetch, send, answers, lent, ended, address} = await start()
  void fetch(upload(3)) // somebody's file, which happens to be as large
  await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1))
  answers[0].resolve(new Response('{}'))
  for (const way of ['client/v1/media/download', 'media/v3/download', 'client/v1/media/thumbnail']) {
    const answer = await fetch(download(address(), way))
    expect([answer.url, new Uint8Array(await answer.arrayBuffer())]).toEqual([download(address(), way), PICTURE])
  }
  void fetch(upload(4))
  const mine = upload(3)
  const going = fetch(mine)
  await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(3))
  answers[1].resolve(new Response('{}'))
  await Promise.resolve()
  expect(ended).not.toHaveBeenCalled()
  const which = send.mock.calls.findIndex(([input]) => input === mine)
  answers[which].resolve(new Response('{}'))
  await going
  expect(await lent).toBe(address())
  expect((await fetch(new Request(download(address())))).status, 'then it’s gone, and no server is asked').toBe(404)
  expect(send).toHaveBeenCalledTimes(3)
})

it.each([
  ['the server refuses it', (answer: PromiseWithResolvers<Response>) => answer.resolve(new Response('{}', {status: 403}))],
  ['the connection goes', (answer: PromiseWithResolvers<Response>) => answer.reject(new TypeError('Failed to fetch'))],
])('gives no address if %s', async (_, end) => {
  const {fetch, send, answers, lent, address} = await start()
  await fetch(download(address()))
  fetch(upload(3)).catch(() => {})
  await vi.waitFor(() => expect(send).toHaveBeenCalled())
  end(answers[0])
  await expect(lent).rejects.toThrow()
  expect((await fetch(download(address()))).status).toBe(404)
})

it('takes one after the other, because two can be as large', async () => {
  const answers: PromiseWithResolvers<Response>[] = []
  const {fetch, lend} = answerForLinkPictures(() => {
    const answer = Promise.withResolvers<Response>()
    answers.push(answer)
    return answer.promise
  })
  const ended: string[] = []
  /** As the engine does it, which goes on with what it was asked for. */
  const begin = (name: string) => void lend(PICTURE, async address => {
    void fetch(download(address)).then(() => fetch(upload(3))).catch(() => {})
  }).then(() => ended.push(name), () => ended.push(`${name} failed`))
  begin('one')
  begin('two')
  await vi.waitFor(() => expect(answers).toHaveLength(1))
  answers[0].resolve(new Response('{}', {status: 500}))
  await vi.waitFor(() => expect(answers).toHaveLength(2))
  expect(ended).toEqual(['one failed'])
  answers[1].resolve(new Response('{}'))
  await vi.waitFor(() => expect(ended).toEqual(['one failed', 'two']))
})

it('gives up if it takes too long', async () => {
  vi.useFakeTimers()
  const {lent} = await start()
  const refused = expect(lent).rejects.toThrow('too long')
  await vi.advanceTimersByTimeAsync(60_000)
  await refused
  vi.useRealTimers()
})

it('passes on everything else', async () => {
  const {fetch} = answerForLinkPictures(async () => new Response('other'))
  expect(await (await fetch(download('mxc://one.example/abc'))).text()).toBe('other')
})

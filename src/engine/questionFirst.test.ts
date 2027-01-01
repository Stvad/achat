import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {createQuestionFirst} from './questionFirst'

const SEND = 'https://hs.example/_matrix/client/v3/rooms/!a/send/m.room.encrypted/1'
const SYNC = 'https://hs.example/_matrix/client/unstable/org.matrix.simplified_msc3575/sync?pos=1'
beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })
const settle = () => vi.advanceTimersByTimeAsync(0)

/** A server whose answers come when the test says so, and what the engine has heard, in its order. */
const setUp = () => {
  const answers = new Map<string, PromiseWithResolvers<Response>>()
  const heard: string[] = []
  const {ask, around} = createQuestionFirst()
  const fetch = around(async input => {
    const answer = Promise.withResolvers<Response>()
    answers.set(String(input), answer)
    return answer.promise
  })
  const request = (url: string, name: string) => fetch(url).then(() => { heard.push(name) }, () => { heard.push(`${name} failed`) })
  const answer = async (url: string) => {
    answers.get(url)!.resolve(new Response('{}'))
    await settle()
  }
  /** As the engine does: it knows its question once the server has taken it, and something of its own is done. */
  const question = () => ask(async () => {
    await request(SEND, 'sent')
    await Promise.resolve()
    heard.push('known')
  })
  return {ask, answers, heard, request, answer, question}
}

it('lets news wait until the engine knows the question that it has just sent', async () => {
  const {heard, request, answer, question} = setUp()
  void request(SYNC, 'news')
  void question()
  await settle()
  await answer(SYNC)
  expect(heard).toEqual([])
  await answer(SEND)
  expect(heard).toEqual(['sent', 'known', 'news'])
})

it('holds up nothing before the question goes out, because that can need news itself', async () => {
  const {ask, heard, request, answer} = setUp()
  void ask(() => new Promise(() => {}))
  void request(SYNC, 'news')
  await settle()
  await answer(SYNC)
  expect(heard).toEqual(['news'])
})

it('holds up nothing for other messages, nor once the question is out', async () => {
  const {heard, request, answer, question} = setUp()
  void request(SEND, 'a message')
  void request(SYNC, 'news')
  await settle()
  await answer(SYNC)
  expect(heard).toEqual(['news'])
  await answer(SEND)
  void question()
  await settle()
  await answer(SEND)
  void request(SYNC, 'more news')
  await settle()
  await answer(SYNC)
  expect(heard).toEqual(['news', 'a message', 'sent', 'known', 'more news'])
})

it('lets only news wait', async () => {
  const other = 'https://hs.example/_matrix/client/v3/keys/query'
  const {heard, request, answer, question} = setUp()
  void question()
  void request(other, 'keys')
  await settle()
  await answer(other)
  expect(heard).toEqual(['keys'])
})

it('goes on after ten seconds without an answer, and at once when the question fails', async () => {
  const {ask, answers, heard, request, answer, question} = setUp()
  void question()
  void request(SYNC, 'news')
  await settle()
  await answer(SYNC)
  await vi.advanceTimersByTimeAsync(9_999)
  expect(heard).toEqual([])
  await vi.advanceTimersByTimeAsync(1)
  expect(heard).toEqual(['news'])

  const failing = ask(async () => {
    await request(SEND, 'second')
    throw new Error('no')
  })
  const failed = expect(failing).rejects.toThrow('no')
  void request(SYNC, 'more news')
  await settle()
  await answer(SYNC)
  expect(heard).toEqual(['news'])
  answers.get(SEND)!.reject(new TypeError('offline'))
  await settle()
  await failed
  expect(heard).toEqual(['news', 'second failed', 'more news'])
})

it('gives each question its ten seconds', async () => {
  const {heard, request, answer, question} = setUp()
  void question()
  await vi.advanceTimersByTimeAsync(8000)
  await answer(SEND)
  void question()
  void request(SYNC, 'news')
  await settle()
  await answer(SYNC)
  await vi.advanceTimersByTimeAsync(9000)
  expect(heard).toEqual(['sent', 'known'])
  await answer(SEND)
  expect(heard).toEqual(['sent', 'known', 'sent', 'known', 'news'])
})

// @vitest-environment node
// (a request can be read only once there, as in browsers)
import {expect, it, onTestFinished, vi} from 'vitest'
import {askAgainIfOvertaken} from './overtaken'

const QUERY = 'https://hs.example/_matrix/client/v3/keys/query'
/** Each request waits until the test answers it. */
const setUp = () => {
  const asked: {body: Promise<string>; answer: (says: string | ReadableStream, whose?: readonly string[], status?: number) => void; answerWith: (body: object) => void; fail: () => void}[] = []
  const send = vi.fn<typeof fetch>((input, init) => new Promise((resolve, reject) => {
    const answerWith = (body: object, status = 200) => resolve(Response.json(body, {status}))
    asked.push({body: new Request(input, init).text(), answerWith, fail: () => reject(new TypeError('no connection')),
      answer: (says, whose = ['@bob:x'], status = 200) => typeof says === 'string' ? answerWith({says, device_keys: Object.fromEntries(whose.map(id => [id, {PHONE: says}]))}, status) : resolve(new Response(says, {status}))})
  }))
  const ask = askAgainIfOvertaken(send)
  const heard = vi.fn<(text: string) => void>()
  const query = (...ids: string[]) => ask(new Request(QUERY, {method: 'POST', body: JSON.stringify({device_keys: Object.fromEntries(ids.map(id => [id, []]))})})).then(answer => answer.json() as Promise<{says: string}>).then(({says}) => heard(says), (error: Error) => heard(error.message))
  return {asked, heard, query, ask, send}
}
const settled = () => new Promise(resolve => { setTimeout(resolve) })

it('asks again, with the same words, if another answer said something else about the same person meanwhile', async () => {
  const {asked, heard, query} = setUp()
  void query('@bob:x')
  void query('@bob:x', '@carol:x')
  await vi.waitFor(() => expect(asked).toHaveLength(2))
  asked[1]!.answer('newer')
  await settled()
  asked[0]!.answer('older')
  await vi.waitFor(() => expect(asked).toHaveLength(3))
  expect(heard.mock.calls).toEqual([['newer']])
  expect(await asked[2]!.body).toBe(await asked[0]!.body)
  asked[2]!.answer('newest')
  await vi.waitFor(() => expect(heard.mock.calls).toEqual([['newer'], ['newest']]))
})

it('takes an answer that says the same as the last one, whichever was asked first', async () => {
  const {asked, heard, query} = setUp()
  for (let i = 0; i < 8; i++) void query('@alice:x', '@bob:x')
  await vi.waitFor(() => expect(asked).toHaveLength(8))
  const [alice, bob] = [{PHONE: {name: 'phone', keys: ['a', 'b']}, TABLET: {}}, {LAPTOP: {}}]
  asked.toReversed().forEach(({answerWith}, i) => answerWith({says: String(i), device_keys: i % 2 ? {'@alice:x': alice, '@bob:x': bob} : {'@bob:x': bob, '@alice:x': {TABLET: {}, PHONE: {keys: ['a', 'b'], name: 'phone'}}}}))
  await vi.waitFor(() => expect(heard).toHaveBeenCalledTimes(8))
  await settled()
  expect(asked, 'in whatever order the server names things').toHaveLength(8)
})

it('goes by the last answer, and not by any that came since the question', async () => {
  const {asked, heard, query} = setUp()
  for (let i = 0; i < 3; i++) void query('@bob:x')
  await vi.waitFor(() => expect(asked).toHaveLength(3))
  asked[1]!.answer('before')
  await settled()
  asked[2]!.answer('after')
  await vi.waitFor(() => expect(asked).toHaveLength(4))
  asked[3]!.answer('after')
  await vi.waitFor(() => expect(heard.mock.calls.flat()).toEqual(['before', 'after']))
  asked[0]!.answer('before')
  await vi.waitFor(() => expect(asked).toHaveLength(5))
})

const [older, newer] = [{'@bob:x': {keys: 'older'}}, {'@bob:x': {keys: 'newer'}}]
it.each([
  ['names only the main key in the older one', {master_keys: older}, {device_keys: {'@bob:x': {}}, master_keys: newer}],
  ['names only the main key in the newer one', {device_keys: {'@bob:x': {}}, master_keys: older}, {device_keys: {}, master_keys: newer}],
  ['differs only in the main key', {device_keys: {'@bob:x': {}}, master_keys: older}, {device_keys: {'@bob:x': {}}, master_keys: newer}],
  ['differs only in the key for one’s own devices', {device_keys: {'@bob:x': {}}, self_signing_keys: older}, {device_keys: {'@bob:x': {}}, self_signing_keys: newer}],
  ['differs only in the key for others', {device_keys: {'@bob:x': {}}, user_signing_keys: older}, {device_keys: {'@bob:x': {}}, user_signing_keys: newer}],
  ['has something in it that can’t be right', {device_keys: older, master_keys: null, user_signing_keys: 'none'}, {device_keys: newer, master_keys: 7}],
])('asks again also if the server %s', async (_, first, second) => {
  const {asked, heard, query} = setUp()
  void query('@bob:x')
  void query('@bob:x')
  await vi.waitFor(() => expect(asked).toHaveLength(2))
  asked[1]!.answerWith({says: 'newer', ...second})
  await settled()
  asked[0]!.answerWith({says: 'older', ...first})
  await vi.waitFor(() => expect(asked).toHaveLength(3))
  expect(heard.mock.calls.flat()).toEqual(['newer'])
})

it('goes by whom an answer names, also if the question didn’t', async () => {
  const {asked, heard, query} = setUp()
  void query('@carol:x')
  void query('@bob:x')
  await vi.waitFor(() => expect(asked).toHaveLength(2))
  asked[1]!.answer('newer')
  await settled()
  asked[0]!.answer('older', ['@bob:x', '@carol:x'])
  await vi.waitFor(() => expect(asked).toHaveLength(3))
  expect(heard.mock.calls.flat()).toEqual(['newer'])
})

it('asks again about all of them if only one was overtaken', async () => {
  const {asked, heard, query} = setUp()
  void query('@bob:x', '@carol:x')
  void query('@bob:x')
  await vi.waitFor(() => expect(asked).toHaveLength(2))
  asked[1]!.answer('newer')
  await settled()
  asked[0]!.answer('older', ['@bob:x', '@carol:x'])
  await vi.waitFor(() => expect(asked).toHaveLength(3))
  expect(await asked[2]!.body).toBe(await asked[0]!.body)
  asked[2]!.answer('newest', ['@bob:x', '@carol:x'])
  await vi.waitFor(() => expect(heard.mock.calls.flat()).toEqual(['newer', 'newest']))
})

it('doesn’t take an answer without somebody for one about them, as when their server couldn’t be reached', async () => {
  const {asked, heard, query} = setUp()
  void query('@bob:x', '@carol:x')
  void query('@bob:x', '@carol:x')
  await vi.waitFor(() => expect(asked).toHaveLength(2))
  asked[1]!.answer('nobody', [])
  await settled()
  asked[0]!.answer('both', ['@bob:x', '@carol:x'])
  await vi.waitFor(() => expect(heard.mock.calls.flat()).toEqual(['nobody', 'both']))
  expect(asked).toHaveLength(2)
})

it.each([['fails', () => Promise.reject(new TypeError('no connection')), 'no connection'], ['is refused', () => Response.json({says: 'refused'}, {status: 500}), 'refused']])('says so to the engine if asking again %s', async (_, then, said) => {
  const {asked, heard, query, send} = setUp()
  void query('@bob:x')
  void query('@bob:x')
  await vi.waitFor(() => expect(asked).toHaveLength(2))
  asked[1]!.answer('newer')
  await settled()
  send.mockImplementationOnce(async () => then())
  asked[0]!.answer('older')
  await vi.waitFor(() => expect(heard.mock.calls.flat()).toEqual(['newer', said]))
})

it('gives up when it’s overtaken again and again, so that the engine doesn’t wait for ever', async () => {
  const {asked, heard, query} = setUp()
  void query('@bob:x')
  await vi.waitFor(() => expect(asked).toHaveLength(1))
  for (let at = 0; at < 10; at += 2) {
    void query('@bob:x')
    await vi.waitFor(() => expect(asked).toHaveLength(at + 2))
    asked[at + 1]!.answer(`another ${at}`)
    await settled()
    asked[at]!.answer('overtaken')
    if (at < 8) await vi.waitFor(() => expect(asked).toHaveLength(at + 3))
  }
  await vi.waitFor(() => expect(heard).toHaveBeenLastCalledWith(expect.stringContaining('again and again')))
  expect(asked).toHaveLength(10)
})

it('does so also for the one that was asked last, because they can pass each other on the way there', async () => {
  const {asked, heard, query} = setUp()
  void query('@bob:x')
  void query('@bob:x')
  await vi.waitFor(() => expect(asked).toHaveLength(2))
  asked[0]!.answer('first')
  await settled()
  asked[1]!.answer('second')
  await vi.waitFor(() => expect(asked).toHaveLength(3))
  expect(heard.mock.calls).toEqual([['first']])
})

it('leaves alone what’s about others, or was asked after the last answer', async () => {
  const {asked, heard, query} = setUp()
  void query('@bob:x')
  void query('@carol:x')
  await vi.waitFor(() => expect(asked).toHaveLength(2))
  asked[1]!.answer('carol', ['@carol:x'])
  await settled()
  asked[0]!.answer('bob')
  await settled()
  void query('@bob:x')
  await vi.waitFor(() => expect(asked).toHaveLength(3))
  asked[2]!.answer('bob again')
  await vi.waitFor(() => expect(heard.mock.calls.flat()).toEqual(['carol', 'bob', 'bob again']))
  expect(asked).toHaveLength(3)
})

it('goes by when an answer is here to its end, and not by one that failed', async () => {
  const {asked, heard, query} = setUp()
  for (let i = 0; i < 4; i++) void query('@bob:x')
  await vi.waitFor(() => expect(asked).toHaveLength(4))
  let end = () => {}
  asked[0]!.answer(new ReadableStream({start: body => {
    body.enqueue(new TextEncoder().encode('{"says":"slow",'))
    end = () => { body.enqueue(new TextEncoder().encode('"device_keys":{"@bob:x":{}}}')); body.close() }
  }}))
  asked[1]!.fail()
  asked[2]!.answer('refused', ['@bob:x'], 500)
  await settled()
  asked[3]!.answer('whole')
  await vi.waitFor(() => expect(heard.mock.calls.flat()).toEqual(['no connection', 'refused', 'whole']))
  expect(asked, 'none of these is a reason to ask again').toHaveLength(4)
  end()
  await vi.waitFor(() => expect(asked).toHaveLength(5))
})

it('takes one that’s cut off for none', async () => {
  const {asked, heard, query} = setUp()
  void query('@bob:x')
  void query('@bob:x')
  await vi.waitFor(() => expect(asked).toHaveLength(2))
  asked[1]!.answer(new ReadableStream({start: body => {
    body.enqueue(new TextEncoder().encode('{"device_'))
    body.error(new TypeError('cut off'))
  }}))
  await vi.waitFor(() => expect(heard.mock.calls.flat()).toEqual(['cut off']))
  asked[0]!.answer('whole')
  await vi.waitFor(() => expect(heard.mock.calls.flat()).toEqual(['cut off', 'whole']))
})

it('compares nothing while only one question is out', async () => {
  const {ask, send} = setUp()
  send.mockResolvedValueOnce(Response.json({device_keys: {'@bob:x': {}}}))
  const parse = vi.spyOn(JSON, 'parse')
  onTestFinished(() => parse.mockRestore())
  await ask(QUERY, {method: 'POST', body: '{}'})
  expect(parse).not.toHaveBeenCalled()
})

it('lets everything else through as it is, and doesn’t read it', async () => {
  const {ask, send} = setUp()
  const news = Response.json({device_keys: {}})
  const copy = vi.spyOn(news, 'clone')
  send.mockResolvedValueOnce(news)
  expect(await ask('https://hs.example/_matrix/client/v3/sync', {method: 'GET'})).toBe(news)
  expect(copy).not.toHaveBeenCalled()
  expect(send).toHaveBeenCalledExactlyOnceWith('https://hs.example/_matrix/client/v3/sync', {method: 'GET'})
})

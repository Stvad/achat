import {expect, it, vi} from 'vitest'
import {askAgainAfterNewIdentity} from './newIdentity'

const [QUERY, UPLOAD] = ['https://hs.example/_matrix/client/v3/keys/query', 'https://hs.example/_matrix/client/v3/keys/device_signing/upload']
/** Each request waits until the test answers it. */
const setUp = () => {
  const asked: {path: string; body: Promise<string>; answer: (text: string, status?: number) => void; fail: () => void}[] = []
  const send = vi.fn<typeof fetch>((input, init) => new Promise((resolve, reject) => {
    const request = new Request(input, init)
    asked.push({path: new URL(request.url).pathname.split('/v3/')[1]!, body: request.text(), answer: (text, status = 200) => resolve(new Response(text, {status})), fail: () => reject(new TypeError('no connection'))})
  }))
  const ask = askAgainAfterNewIdentity(send)
  const heard = vi.fn<(text: string) => void>()
  return {
    asked, heard,
    query: () => void ask(new Request(QUERY, {method: 'POST', body: 'whose?'})).then(answer => answer.text()).then(heard),
    upload: () => ask(UPLOAD, {method: 'POST', body: 'new keys'}),
  }
}
const settled = () => new Promise(resolve => setTimeout(resolve))

it('asks again, with the same words, if the server took new keys since the question', async () => {
  const {asked, heard, query, upload} = setUp()
  query()
  const uploading = upload()
  asked[1]!.answer('{}')
  await uploading
  asked[0]!.answer('old')
  await settled()
  expect(heard).not.toHaveBeenCalled()
  expect(asked.map(({path}) => path)).toEqual(['keys/query', 'keys/device_signing/upload', 'keys/query'])
  expect(await asked[2]!.body).toBe('whose?')
  asked[2]!.answer('new')
  await settled()
  expect(heard).toHaveBeenCalledExactlyOnceWith('new')
})

it('keeps an answer while new keys are on their way, whichever was asked first', async () => {
  const {asked, heard, query, upload} = setUp()
  query()
  void upload()
  query()
  asked[0]!.answer('old')
  asked[2]!.answer('old or new')
  await settled()
  expect(heard).not.toHaveBeenCalled()
  asked[1]!.answer('{}')
  await settled()
  asked[3]!.answer('new')
  asked[4]!.answer('new')
  await settled()
  expect(heard.mock.calls).toEqual([['new'], ['new']])
})

it('gives the answer that it has if the server refused them, as it does before the password', async () => {
  const {asked, heard, query, upload} = setUp()
  query()
  void upload()
  asked[0]!.answer('old')
  asked[1]!.answer('{}', 401)
  await settled()
  expect(heard).toHaveBeenCalledExactlyOnceWith('old')
  expect(asked).toHaveLength(2)
})

it('asks again if nobody knows whether the server took them', async () => {
  const {asked, heard, query, upload} = setUp()
  query()
  const uploading = expect(upload()).rejects.toThrow('no connection')
  asked[0]!.answer('old')
  asked[1]!.fail()
  await uploading
  await settled()
  asked[2]!.answer('new')
  await settled()
  expect(heard).toHaveBeenCalledExactlyOnceWith('new')
})

it('leaves everything else as it is, also a question from after', async () => {
  const {asked, heard, query, upload} = setUp()
  const uploading = upload()
  asked[0]!.answer('{}')
  expect(await (await uploading).text()).toBe('{}')
  query()
  asked[1]!.answer('new')
  await settled()
  expect(heard).toHaveBeenCalledExactlyOnceWith('new')
  expect(asked).toHaveLength(2)
})

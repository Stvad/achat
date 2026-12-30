import {expect, it, vi} from 'vitest'
import {watchReceipts, type ReceiptNews} from './receiptWatch'

const SYNC = 'https://x.org/_matrix/client/unstable/org.matrix.simplified_msc3575/sync'
const receipts = (rooms: object) => ({extensions: {receipts: {rooms}}})
const BY_BEA = receipts({'!r:x': {type: 'm.receipt', content: {$1: {'m.read': {'@bea:x': {ts: 5}}}}}})
/** The answers of the server, one after the other. */
const watching = (...answers: (object | string | Response)[]) => {
  const news: (readonly ReceiptNews[])[] = []
  const send = vi.fn(async () => {
    const answer = answers.shift() ?? {}
    return answer instanceof Response ? answer : new Response(typeof answer === 'string' ? answer : JSON.stringify(answer))
  })
  const watched = watchReceipts(send, each => news.push(each))
  return {news, ask: async (position = '', url = SYNC) => {
    const response = await watched(`${url}?${position && `pos=${position}&`}timeout=1`)
    const text = await response.text()
    await new Promise(resolve => setTimeout(resolve))
    return text
  }}
}

it('tells who has read something, once the engine asks for what comes after that answer', async () => {
  const {news, ask} = watching({pos: 'a', ...BY_BEA}, {pos: 'b'})
  expect(JSON.parse(await ask()), 'the engine gets it as it is').toEqual({pos: 'a', ...BY_BEA})
  expect(news, 'the engine hasn’t worked through it').toEqual([])
  await ask('elsewhere')
  expect(news, 'that was its other sync').toEqual([])
  await ask('a')
  expect(news).toEqual([[{roomId: '!r:x', personId: '@bea:x', eventId: '$1', at: 5, threadId: null, isForAll: true}]])
  await ask('a')
  expect(news, 'only once').toHaveLength(1)
})

it('tells all who have, and in which thread', async () => {
  const {news, ask} = watching({pos: 'a', ...receipts({'!r:x': {content: {
    $1: {'m.read': {'@bea:x': {ts: 5, thread_id: 'main'}, '@cy:x': {}}}, $2: {'m.read': {'@bea:x': {ts: '6', thread_id: '$root'}}, 'm.read.private': {'@me:x': {ts: 7}}},
  }}, '!other:x': {content: {$3: {'m.read': {'@cy:x': 'then'}}}}})})
  await ask()
  await ask('a')
  expect(news[0].map(({roomId, personId, eventId, at, threadId, isForAll}) => [roomId, personId, eventId, at, threadId, isForAll])).toEqual([
    ['!r:x', '@bea:x', '$1', 5, null, false], ['!r:x', '@cy:x', '$1', null, null, true], ['!r:x', '@bea:x', '$2', null, '$root', false], ['!other:x', '@cy:x', '$3', null, null, true],
  ])
})

it('tells it also if the engine asks sooner than the answer is looked through', async () => {
  const news: unknown[] = []
  const slow = Promise.withResolvers<string>()
  const first = Object.assign(new Response('{}'), {clone: () => ({text: () => slow.promise})}) as unknown as Response
  const answers = [first, new Response('{}')]
  const watched = watchReceipts(async () => answers.shift()!, each => news.push(each))
  await watched(SYNC)
  await watched(`${SYNC}?pos=a`)
  slow.resolve(JSON.stringify({pos: 'a', ...BY_BEA}))
  await vi.waitFor(() => expect(news).toHaveLength(1))
})

it('says nothing of what only the reader is told, nor of an answer that makes no sense, and passes all of them on', async () => {
  const wrong = [
    receipts({'!r:x': {content: {$1: {'m.read.private': {'@me:x': {ts: 5}}, about: 'm.read'}}}}), receipts({'!r:x': {content: {$1: {'m.read': 'Bea'}}}}), receipts({'!r:x': '"m.read"'}), {extensions: {receipts: '"m.read"'}},
  ].map(each => ({pos: 'a', ...each}))
  for (const answer of [...wrong, '"m.read"', 'null "m.read"', {...BY_BEA}, new Response(JSON.stringify({pos: 'a', ...BY_BEA}), {status: 502})]) {
    const {news, ask} = watching(answer, {})
    if (!(answer instanceof Response)) expect(await ask()).toBe(typeof answer === 'string' ? answer : JSON.stringify(answer))
    else await ask()
    await ask('a')
    expect(news).toEqual([])
  }
})

it('leaves other requests alone, and keeps only a few answers that the engine doesn’t go on from', async () => {
  const other = watching({pos: 'a', ...BY_BEA})
  await other.ask('', 'https://x.org/_matrix/client/v3/rooms')
  await other.ask('a')
  expect(other.news).toEqual([])
  const answers = ['a', 'b', 'c', 'd', 'e', 'f'].map(pos => ({pos, ...BY_BEA}))
  const {news, ask} = watching(...answers)
  for (let i = 0; i < answers.length; i++) await ask()
  await ask('a')
  expect(news).toEqual([])
  await ask('b')
  expect(news, 'also after another sync has begun').toHaveLength(1)
})

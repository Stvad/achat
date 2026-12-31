// @vitest-environment node
// (a request can be read only once there, as in browsers)
import {expect, it, vi} from 'vitest'
import {askForNewestMembers} from './memberList'

const ROOM = '!room:hs.example'
const V3 = 'https://hs.example/_matrix/client'
const [LIST, SYNC] = [`${V3}/v3/rooms/${encodeURIComponent(ROOM)}/members`, `${V3}/unstable/org.matrix.simplified_msc3575/sync?pos=1`]
const saying = (roomId: string, type = 'm.room.member') => JSON.stringify({pos: '2', rooms: {[roomId]: {timeline: [{type, state_key: '@bob:x', content: {}}]}}})
/** Each request waits until the test answers it. */
const setUp = () => {
  const asked: {url: string; signal: AbortSignal | null; answer: (text: string, status?: number) => Promise<void>}[] = []
  const ask = askForNewestMembers(async (input, init) => {
    const request = new Request(input, init)
    return new Promise(resolve => asked.push({url: request.url, signal: init?.signal ?? (input as Request).signal ?? null, answer: async (text, status = 200) => {
      resolve(new Response(text, {status}))
      await settled()
    }}))
  })
  const heard = vi.fn<(text: string) => void>()
  return {asked, heard, list: (url = LIST) => void ask(new Request(url)).then(answer => answer.text()).then(heard), sync: () => ask(SYNC, {method: 'POST', body: '{}'})}
}
const settled = async () => { for (let i = 0; i < 10; i++) await new Promise(resolve => setImmediate(resolve)) }

it('asks again if a sync has said meanwhile that somebody came or went', async () => {
  const {asked, heard, list, sync} = setUp()
  list()
  void sync()
  await asked[1]!.answer(saying(ROOM))
  await asked[0]!.answer('old')
  expect(heard).not.toHaveBeenCalled()
  expect(asked.map(({url}) => url)).toEqual([LIST, SYNC, LIST])
  await asked[2]!.answer('new')
  expect(heard).toHaveBeenCalledExactlyOnceWith('new')
})

it.each([
  ['of another room', saying('!other:hs.example')],
  ['about something else', saying(ROOM, 'm.room.message')],
])('doesn’t for a sync %s', async (_, news) => {
  const {asked, heard, list, sync} = setUp()
  list()
  void sync()
  await asked[1]!.answer(news)
  await asked[0]!.answer('list')
  expect(heard).toHaveBeenCalledExactlyOnceWith('list')
  expect(asked).toHaveLength(2)
})

it('leaves a sync from before, a refusal and any other question as they are', async () => {
  const {asked, heard, list, sync} = setUp()
  void sync()
  await asked[0]!.answer(saying(ROOM))
  list()
  await asked[1]!.answer('list')
  expect(heard).toHaveBeenLastCalledWith('list')
  list()
  void sync()
  await asked[3]!.answer(saying(ROOM))
  await asked[2]!.answer('no', 403)
  expect(heard).toHaveBeenLastCalledWith('no')
  list(`${LIST}?membership=ban`)
  await asked[4]!.answer('banned')
  expect(heard).toHaveBeenLastCalledWith('banned')
  expect(asked).toHaveLength(5)
})

it('takes what there is in the end where somebody comes or goes all the time', async () => {
  const {asked, heard, list, sync} = setUp()
  list()
  for (let i = 0; i < 9 && !heard.mock.calls.length; i++) {
    const mine = asked.at(-1)!
    void sync()
    await asked.at(-1)!.answer(saying(ROOM))
    await mine.answer(`list ${i}`)
  }
  expect(heard).toHaveBeenCalledExactlyOnceWith('list 4')
})

it('passes on when the engine gives up', async () => {
  const given: (AbortSignal | undefined)[] = []
  const ask = askForNewestMembers(async input => {
    given.push((input as Request).signal)
    return new Response('{}')
  })
  const engine = new AbortController()
  await ask(new Request(LIST, {signal: engine.signal}))
  engine.abort()
  expect(given[0]!.aborted).toBe(true)
})

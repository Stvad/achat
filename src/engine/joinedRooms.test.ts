import {afterEach, expect, it, vi} from 'vitest'
import type {Engine} from './engine'
import {askForJoinedRooms} from './joinedRooms'

const ask = (answer: () => Response | Promise<Response>) => {
  let token = 'old'
  const asked = vi.fn<(url: URL, options: RequestInit) => Promise<Response>>(async () => answer())
  vi.stubGlobal('fetch', asked)
  const rpc = {
    session: {accessToken: async () => token, listAccounts: async () => ['OLD', 'D'].map(device_id => ({user_id: '@me:x', device_id, homeserver: `https://${device_id.toLowerCase()}.example/`}))},
    account: {data: async () => { token = 'new' }},
  }
  return {asked, rooms: askForJoinedRooms({rpc} as unknown as Engine, {userId: '@me:x', deviceId: 'D'})}
}
afterEach(() => void vi.unstubAllGlobals())

it('asks the server, with a token that was just renewed', async () => {
  const {asked, rooms} = ask(() => Response.json({joined_rooms: ['!a:x', 5, '!b:x']}))
  expect(await rooms).toEqual(['!a:x', '!b:x'])
  const [url, {headers}] = asked.mock.calls[0]
  expect([String(url), headers]).toEqual(['https://d.example/_matrix/client/v3/joined_rooms', {Authorization: 'Bearer new'}])
})

it.each([
  ['refuses', () => Response.json({errcode: 'M_LIMIT_EXCEEDED', joined_rooms: []}, {status: 429})],
  ['isn’t what answers', () => new Response('<!doctype html>')],
  ['says something else', () => Response.json(null)],
  ['doesn’t answer', () => { throw new TypeError('Failed to fetch') }],
])('never takes it for no rooms if the server %s', async (_, answer) => {
  await expect(ask(answer).rooms).rejects.toThrow()
})

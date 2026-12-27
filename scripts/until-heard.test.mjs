// @vitest-environment node
import {once} from 'node:events'
import {createServer} from 'node:http'
import {expect, it} from 'vitest'
import {untilHeard} from './browser/fixture.mjs'

/** Like Synapse when two people's keys arrive at once: `told` turns true only once something else happens to the person. */
const forgetful = async work => {
  const server = createServer((request, response) => {
    if (request.method === 'PUT' && request.url.startsWith('/_matrix/client/v3/user/%40bob%3Alocalhost/account_data/') && request.headers.authorization === 'Bearer his') state.told = true
    request.resume().on('end', () => response.end('{}'))
  }).listen(0, '127.0.0.1')
  const state = {told: false}
  await once(server, 'listening')
  const client = {baseUrl: `http://127.0.0.1:${server.address().port}`, getUserId: () => '@bob:localhost', getAccessToken: () => 'his'}
  try {
    return await work(client, state)
  } finally {
    server.close()
  }
}

it('hears of what the server forgot to tell', () => forgetful(async (client, state) => {
  await untilHeard(client, 'the news', () => state.told)
}))

it('leaves a server alone that tells at once', () => forgetful(async (client, state) => {
  expect(await untilHeard(client, 'the news', () => 'told')).toBe('told')
  expect(state.told).toBe(false)
}))

// @vitest-environment node
import {once} from 'node:events'
import {createServer} from 'node:http'
import {expect, it} from 'vitest'
import {untilHeard} from './browser/fixture.mjs'

/** Like Synapse when two people's keys arrive at once: `told` turns true only once something else happens to the person. */
const forgetful = async (work, answer = response => response.end('{}')) => {
  const server = createServer((request, response) => {
    if (request.method === 'PUT' && request.url.startsWith('/_matrix/client/v3/user/%40bob%3Alocalhost/account_data/') && request.headers.authorization === 'Bearer his') state.told = true
    request.resume().on('end', () => answer(response))
  }).listen(0, '127.0.0.1')
  const state = {told: false}
  await once(server, 'listening')
  const client = {baseUrl: `http://127.0.0.1:${server.address().port}`, getUserId: () => '@bob:localhost', getAccessToken: () => 'his'}
  try {
    return await work(client, state)
  } finally {
    server.close()
    server.closeAllConnections()
  }
}

it.concurrent('hears of what the server forgot to tell', () => forgetful(async (client, state) => {
  await untilHeard(client, 'the news', () => state.told)
}))

it.concurrent('leaves a server alone that tells soon', () => forgetful(async (client, state) => {
  let looks = 0
  await untilHeard(client, 'the news', () => ++looks === 4)
  expect(state.told).toBe(false)
}))

it.concurrent('goes on waiting when it gets no answer', () => forgetful(async client => {
  let looks = 0
  await untilHeard(client, 'the news', () => ++looks === 23) // just over two seconds
}, () => {}))

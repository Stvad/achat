// @vitest-environment node
import assert from 'node:assert/strict'
import {once} from 'node:events'
import {createServer} from 'node:http'
import {expect, it} from 'vitest'
import {until, untilHeard} from './browser/fixture.mjs'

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

it.concurrent('takes a check that fails for one that says no, and tells why in the end', async () => {
  let room
  setTimeout(() => { room = {members: 2} }, 150)
  expect(await until('the room', () => room.members === 2)).toBe(true)
  await expect(until('another', () => null.members, 200)).rejects.toThrow(/^Timed out waiting for another: Cannot read properties of null/)
})

it.concurrent('doesn’t wait for what can’t get better by that', async () => {
  let looks = 0
  await expect(until('taps', () => { looks++; assert.equal(looks, 2); return true })).rejects.toThrow('strictly equal')
  expect(looks).toBe(1)
})

it.concurrent('hears of what the server forgot to tell also when the check fails until then', () => forgetful(async (client, state) => {
  await untilHeard(client, 'the news', () => { if (!state.told) throw new Error('no such room'); return true })
}))

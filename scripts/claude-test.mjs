#!/usr/bin/env node
// @Claude from end to end, on this machine: a real homeserver, the setup script, the real Worker and
// database under `wrangler dev`, and stand-ins for GitHub and Anthropic. The cases are in
// worker/claude/claude.test.ts; this shows that the pieces fit the real servers.
import assert from 'node:assert/strict'
import {createHmac} from 'node:crypto'
import {createServer} from 'node:http'
import {createVapidKey} from '../worker/webpush.ts'
import {client, connect, signIn} from './claude-setup.mjs'
import {freePort, startHomeserver} from './homeserver.mjs'
import {startWorker, until} from './local-worker.mjs'

const LIMIT_S = process.env.CI ? 240 : 60
const PASSWORD = 'test-password'
const SECRET = 'webhook-secret'
const ago = minutes => new Date(Date.now() - minutes * 60_000).toISOString()
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')
const cleanups = []
const step = text => console.log(`claude-test: ${text}`)

const serve = async handle => {
  const port = await freePort()
  const server = createServer(async (request, response) => {
    const chunks = []
    for await (const chunk of request) chunks.push(chunk)
    const [status, body] = handle(request, Buffer.concat(chunks).toString())
    response.writeHead(status).end(Buffer.isBuffer(body) ? body : JSON.stringify(body))
  }).listen(port, '127.0.0.1')
  cleanups.push(() => server.close())
  return `http://127.0.0.1:${port}`
}

const startGitHub = async () => {
  const github = {pull: null, checks: 'in_progress', merges: [], odd: []}
  const repository = '/repos/Stvad/achat/'
  github.url = await serve((request, body) => {
    const path = request.url.startsWith(repository) ? request.url.slice(repository.length) : request.url
    if (request.headers.authorization !== 'Bearer github-token') github.odd.push(`${path} without the token`)
    if (path === 'pulls/7') return [200, github.pull]
    if (path.startsWith('actions/workflows/check.yml/runs?')) return [200, {workflow_runs: [{status: github.checks, conclusion: 'success', created_at: ago(1), pull_requests: [{number: 7, base: {ref: 'rust-engine'}}]}]}]
    if (path.startsWith('issues/7/events?')) return [200, []]
    if (path.startsWith('compare/rust-engine...')) return [200, {files: [{filename: 'src/app/dates.ts', additions: 3, deletions: 1}], merge_base_commit: {sha: 'base'}}]
    if (path.startsWith('contents/?ref=')) return [200, [{name: 'after.png', type: 'file', size: PNG.length}]]
    if (path.startsWith('contents/after.png?ref=')) return [200, PNG]
    if (path === 'pulls/7/merge' && request.method === 'PUT') {
      github.merges.push(JSON.parse(body))
      Object.assign(github.pull, {state: 'closed', merged_at: 'now'})
      return [200, {merged: true}]
    }
    github.odd.push(`${request.method} ${path}`)
    return [404, {}]
  })
  return github
}

const run = async () => {
  const fires = []
  const [homeserver, github, port, vapid] = await Promise.all([startHomeserver("ip_range_whitelist: ['127.0.0.1', '::1']"), startGitHub(), freePort(), createVapidKey()])
  cleanups.push(homeserver.stop)
  const task = await serve((request, body) => {
    fires.push({authorization: request.headers.authorization, version: request.headers['anthropic-version'], brief: JSON.parse(JSON.parse(body).text)})
    return [200, {type: 'routine_fire', claude_code_session_id: 'session_1', claude_code_session_url: 'https://claude.ai/code/session_1'}]
  })

  const matrix = (token, ...request) => client(homeserver.url, token)(...request)
  const register = async username => (await matrix(null, 'POST', 'register', {username, password: PASSWORD, auth: {type: 'm.login.dummy'}})).access_token
  const [owner, friend] = await Promise.all([register('owner'), register('friend'), register('claude')])
  const {room_id: room} = await matrix(owner, 'POST', 'createRoom', {preset: 'private_chat', invite: ['@claude:localhost', '@friend:localhost']})
  await matrix(friend, 'POST', `join/${encodeURIComponent(room)}`, {})
  const inRoom = `rooms/${encodeURIComponent(room)}`

  const {token, claude} = await signIn(homeserver.url, 'claude', PASSWORD)
  const app = `http://127.0.0.1:${port}`
  assert.equal(await connect({homeserver: homeserver.url, token, claude, room, app}), room)
  const {room_id: locked} = await matrix(owner, 'POST', 'createRoom', {preset: 'private_chat', invite: [claude],
    initial_state: [{type: 'm.room.encryption', state_key: '', content: {algorithm: 'm.megolm.v1.aes-sha2'}}]})
  await assert.rejects(connect({homeserver: homeserver.url, token, claude, room: locked, app}), /encrypted/)
  step('the setup connects Claude’s account to the room, and refuses an encrypted one')

  let count = 0
  const send = async (from, content, type = 'm.room.message') => (await matrix(from, 'PUT', `${inRoom}/send/${type}/${count++}`, content)).event_id
  const write = (from, body, more) => send(from, {msgtype: 'm.text', body, 'm.mentions': {}, ...more})
  const said = async () => (await matrix(owner, 'GET', `${inRoom}/messages?dir=b&limit=100`)).chunk
    .filter(({sender, type}) => sender === claude && type === 'm.room.message').reverse()
  const hears = async (words, thread) => until(`Claude to say “${words}”`, async () =>
    (await said()).find(({content}) => content.body.includes(words) && content['m.relates_to']?.event_id === thread))

  // Before the Worker is there, so the homeserver has to keep it and try again.
  await write(owner, 'nobody is addressed here')
  const idea = await write(friend, 'before the edit')
  await send(friend, {msgtype: 'm.text', body: '* weekdays!', 'm.new_content': {msgtype: 'm.text', body: 'weekdays!'}, 'm.relates_to': {rel_type: 'm.replace', event_id: idea}})
  const asked = await write(owner, '@Claude show them', {'m.relates_to': {'m.in_reply_to': {event_id: idea}}})
  const worker = await startWorker(port, {
    VAPID_PRIVATE_KEY: JSON.stringify(vapid), CLAUDE_MATRIX_TOKEN: token, CLAUDE_TASK_URL: `${task}/fire`, CLAUDE_TASK_TOKEN: 'task-token',
    CLAUDE_SETTINGS: JSON.stringify({homeserver: homeserver.url, room, claude, owner: '@owner:localhost', friends: ['@friend:localhost']}),
    GITHUB_TOKEN: 'github-token', GITHUB_WEBHOOK_SECRET: SECRET, GITHUB_API: github.url,
  })
  cleanups.push(worker.stop)
  await hears('https://claude.ai/code/session_1', asked)
  assert.equal(fires.length, 1)
  const [{authorization, version, brief}] = fires
  assert.deepEqual([authorization, version, brief.request, brief.refers_to], ['Bearer task-token', '2026-10-21', '@Claude show them', ['weekdays!']])
  step('a request made while the Worker was away starts one session, and Claude answers in its thread')

  await hears('For now I can only build', await write(friend, '@Claude make it pink'))
  assert.equal(fires.length, 1)
  step('a friend gets a friendly no')

  const webhook = async (event, payload) => {
    const body = JSON.stringify(payload)
    const response = await fetch(`${worker.url}/claude/github`, {method: 'POST', body, headers: {
      'content-type': 'application/json', 'x-github-event': event, 'x-hub-signature-256': `sha256=${createHmac('sha256', SECRET).update(body).digest('hex')}`,
    }})
    assert.equal(response.status, 202)
  }
  github.pull = {
    number: 7, created_at: ago(2), title: 'Show the weekday', state: 'open', draft: false, merged_at: null, mergeable: true,
    body: '## What changed\nDates show the weekday.\n\n## Not tested\nA real iPhone.\n',
    head: {ref: `claude/ask-${brief.request_id}`, sha: 'aaa', repo: {full_name: 'Stvad/achat'}}, base: {ref: 'rust-engine'},
  }
  await webhook('pull_request', {pull_request: {number: 7}})
  await hears('when its checks are done', asked)
  github.checks = 'completed'
  await webhook('workflow_run', {workflow_run: {pull_requests: [{number: 7}]}})
  const result = await hears('Dates show the weekday.', asked)
  assert.match(result.content.body, /^Ready, and the checks passed[^]*✅[^]*│ Not tested: A real iPhone/)
  const picture = (await said()).find(({content}) => content.msgtype === 'm.image')
  const [server, media] = picture.content.url.slice('mxc://'.length).split('/')
  const shown = await fetch(`${homeserver.url}/_matrix/client/v1/media/download/${server}/${media}`, {headers: {authorization: `Bearer ${owner}`}})
  assert.deepEqual(Buffer.from(await shown.arrayBuffer()), PNG)
  step('Claude says when the pull request is there, then what it does, with a screenshot')

  const approve = from => send(from, {'m.relates_to': {rel_type: 'm.annotation', event_id: result.event_id, key: '✅'}}, 'm.reaction')
  await approve(friend)
  await hears('Only an admin’s', asked)
  assert.deepEqual(github.merges, [])
  await approve(owner)
  await hears('Merged. It isn’t live yet', asked)
  assert.deepEqual(github.merges, [{sha: 'aaa', merge_method: 'merge'}])
  step('only the owner’s ✅ merges it, and only that commit')

  assert.equal(fires.length, 1)
  assert.deepEqual(github.odd, [])
}

const cleanUp = async () => {
  for (const cleanup of cleanups.reverse()) await cleanup()
}
setTimeout(() => {
  console.log(`claude-test: FAIL (took over ${LIMIT_S}s)`)
  void cleanUp().finally(() => process.exit(1))
}, LIMIT_S * 1000).unref()
const error = await run().then(() => null, e => e)
if (error) console.error(error)
await cleanUp()
console.log(error ? 'claude-test: FAIL' : 'claude-test: PASS')
process.exit(error ? 1 : 0)

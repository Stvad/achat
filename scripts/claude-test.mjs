#!/usr/bin/env node
// @Claude from end to end, on this machine: a real homeserver, the setup script, the real Worker and
// database under `wrangler dev`, and stand-ins for GitHub and Anthropic. The cases are in
// worker/claude/claude.test.ts; this shows that the pieces fit the real servers.
import assert from 'node:assert/strict'
import {execFile, execFileSync} from 'node:child_process'
import {createHmac} from 'node:crypto'
import {cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {createServer} from 'node:http'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {promisify} from 'node:util'
import {createVapidKey} from '../worker/webpush.ts'
import {COPIED} from '../deploy/deploy.mjs'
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
    response.writeHead(status).end(status === 204 ? null : Buffer.isBuffer(body) ? body : JSON.stringify(body))
  }).listen(port, '127.0.0.1')
  cleanups.push(() => server.close())
  return `http://127.0.0.1:${port}`
}

/** achat's history in small: what's live, and a change on a branch of its own. */
const createHistory = () => {
  const folder = mkdtempSync(join(tmpdir(), 'achat-history-'))
  cleanups.push(() => rmSync(folder, {recursive: true, force: true}))
  const git = (...args) => execFileSync('git', ['-C', folder, '-c', 'user.name=x', '-c', 'user.email=x@x', '-c', 'commit.gpgsign=false', ...args], {encoding: 'utf8'}).trim()
  const commit = file => {
    writeFileSync(join(folder, file), file)
    git('add', '-A')
    git('commit', '-qm', file)
    return git('rev-parse', 'HEAD')
  }
  git('init', '-qb', 'main')
  for (const file of ['wrangler.jsonc', ...COPIED.map(name => `deploy/${name}`)]) cpSync(file, join(folder, file))
  const live = commit('app')
  git('checkout', '-qb', 'change')
  const change = commit('weekday')
  git('checkout', '-q', 'main')
  return {folder, live, change, commit, tip: () => git('rev-parse', 'main'), merge: () => git('merge', '-q', '--no-ff', '-m', 'Merge pull request #7', change)}
}

const startGitHub = async history => {
  const github = {deploys: [], pull: null, checks: 'in_progress', merges: [], odd: []}
  const repository = '/repos/Stvad/achat/'
  github.url = await serve((request, body) => {
    const path = request.url.startsWith(repository) ? request.url.slice(repository.length) : request.url
    if (path === '/repos/Stvad/achat-deploy/actions/workflows/deploy.yml/dispatches' && request.headers.authorization === 'Bearer deploy-token') {
      github.deploys.push(JSON.parse(body))
      return [204, null]
    }
    if (request.headers.authorization !== 'Bearer github-token') github.odd.push(`${path} without the token`)
    if (path === 'pulls/7') return [200, github.pull]
    if (path.startsWith('actions/workflows/check.yml/runs?')) return [200, {workflow_runs: [{status: github.checks, conclusion: 'success', created_at: ago(1), pull_requests: [{number: 7, base: {ref: 'main'}}]}]}]
    if (path.startsWith('issues/7/events?')) return [200, []]
    if (path.startsWith('compare/main...')) return [200, {files: [{filename: 'src/app/dates.ts', additions: 3, deletions: 1}], merge_base_commit: {sha: history.live}}]
    if (path.startsWith('contents/?ref=')) return [200, [{name: 'after.png', type: 'file', size: PNG.length}]]
    if (path.startsWith('contents/after.png?ref=')) return [200, PNG]
    if (path === 'pulls/7/merge' && request.method === 'PUT') {
      github.merges.push(JSON.parse(body))
      history.merge()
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
  const history = createHistory()
  const [homeserver, github, port, vapid] = await Promise.all([startHomeserver("ip_range_whitelist: ['127.0.0.1', '::1']"), startGitHub(history), freePort(), createVapidKey()])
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
    GITHUB_TOKEN: 'github-token', GITHUB_WEBHOOK_SECRET: SECRET, GITHUB_API: github.url, DEPLOY_TOKEN: 'deploy-token',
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
    head: {ref: `claude/ask-${brief.request_id}`, sha: history.change, repo: {full_name: 'Stvad/achat'}}, base: {ref: 'main'},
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
  await hears('It’s being tested once more', asked)
  assert.deepEqual(github.merges, [{sha: history.change, merge_method: 'merge'}])
  step('only the owner’s ✅ merges it, and only that commit')

  // The deploy job's own steps, as deploy/.github/workflows/deploy.yml runs them.
  let live = history.live
  const site = await serve(() => [200, Buffer.from(live)])
  const output = join(history.folder, '.git/output')
  const own = mkdtempSync(join(tmpdir(), 'achat-deploy-'))
  cleanups.push(() => rmSync(own, {recursive: true, force: true}))
  cpSync('deploy', own, {recursive: true})
  cpSync('wrangler.jsonc', join(own, 'wrangler.jsonc'))
  const job = async (approval, ...args) => {
    writeFileSync(output, '')
    await promisify(execFile)('node', ['deploy.mjs', ...args], {cwd: own, env: {...process.env, APPROVAL: approval, THREAD: asked, MATRIX_TOKEN: token, HOMESERVER: homeserver.url,
      ROOM: room, CLAUDE: claude, ADMINS: '@owner:localhost', APP: site, GITHUB_OUTPUT: output, GITHUB_REPOSITORY: 'Stvad/achat-deploy', GITHUB_RUN_ID: '1', GITHUB_RUN_ATTEMPT: '1'}})
    return Object.fromEntries(readFileSync(output, 'utf8').trim().split('\n').map(line => line.split(/=(.*)/s)))
  }
  const decide = ({inputs}) => job(inputs.approval, 'decide', history.folder)
  await until('the deploy job to be started', () => github.deploys.length)
  const merged = history.tip()
  assert.deepEqual(await decide(github.deploys[0]), {thread: asked, sha: merged})
  await job(github.deploys[0].inputs.approval, 'report', 'failure')
  await hears('Putting it live didn’t work', asked)
  live = merged
  await job(github.deploys[0].inputs.approval, 'report', 'success')
  await hears('It’s live.', asked)
  step('the deploy job finds the owner’s ✅ and the merge by itself, and says when it’s live')

  history.commit('unasked')
  assert.deepEqual(await decide(github.deploys[0]), {thread: asked, sha: ''})
  const question = await hears('• unasked', asked)
  await send(owner, {'m.relates_to': {rel_type: 'm.annotation', event_id: question.event_id, key: '✅'}}, 'm.reaction')
  await until('the deploy job to be started again', () => github.deploys.length === 2)
  assert.deepEqual(await decide(github.deploys[1]), {thread: asked, sha: history.tip()})
  step('it asks before putting anything else live, and takes the owner’s ✅ for exactly that')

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

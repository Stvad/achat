// A homeserver, GitHub and Anthropic made of variables, and the real Worker and database between them.
import {createHmac, createVerify, generateKeyPairSync} from 'node:crypto'
import {createTestDatabase} from '../database.testing'
import worker from '../index'
import {APP_ID, BASE_BRANCH, REPOSITORY} from './settings'

const APP_KEY = generateKeyPairSync('rsa', {modulusLength: 2048, publicKeyEncoding: {type: 'spki', format: 'pem'}, privateKeyEncoding: {type: 'pkcs8', format: 'pem'}})
interface File {filename: string; previous_filename?: string; status?: string; additions: number; deletions: number}

export const [ROOM, CLAUDE, OWNER, ADMIN, FRIEND, STRANGER] = ['!room:x', '@claude:x', '@owner:x', '@admin:x', '@friend:x', '@stranger:x']
const SECRET = 'webhook-secret'
type Content = Record<string, unknown>
export const MERGED = {state: 'closed', merged_at: 'now', merge_commit_sha: 'merge-commit'}
interface Sent {
  id: string
  body: string
  content: Content
}

export const SESSION = 'https://claude.ai/code/session_1'
export const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 1, 0, 0, 0, 2, 0, 8])

export const createWorld = ({dailyLimit = 3} = {}) => {
  const {db, rows} = createTestDatabase()
  const events = new Map<string, {sender: string; type: string; content: Content; origin_server_ts: number; unsigned?: object}>()
  const byTxn = new Map<string, {id: string; at: number}>()
  const world = {
    rows,
    events,
    sent: [] as Sent[],
    briefs: [] as Record<string, unknown>[],
    merges: [] as {sha: string; number: string}[],
    /** One answer for each session to start; after that, all start. */
    starts: [] as (Response | Promise<Response> | 'no answer')[],
    /** The next so many messages are refused by the homeserver. */
    refusesMessages: 0,
    pull: null as null | Record<string, unknown> & {head: {ref: string; sha: string; repo: {full_name: string}}; base: {ref: string}},
    checks: 'running' as 'running' | 'success' | 'failure',
    /** Of other pull requests with the same commit. */
    otherRuns: [] as object[],
    files: [{filename: 'src/app/dates.ts', additions: 3, deletions: 1}] as File[],
    /** What the main branch and the pull request have in common. */
    base: 'base-1',
    screenshots: {} as Record<string, Uint8Array<ArrayBuffer>>,
    mergeStatus: 200,
    /** Somebody else merged it a moment before, so GitHub refuses. */
    mergedBefore: false,
    /** Newer pull requests of strangers, from the same branch. */
    strangers: [] as object[],
    /** How often the app asked for a token. */
    tokens: 0,
    /** What's live: a commit, and all those it contains. */
    live: '' as string,
    contained: [] as string[],
    deploy: null as null | 'failure' | 'success' | 'cancelled',
    /** Set it to have GitHub answer everything with this error. */
    githubError: null as number | null,
    /** When the pull request was last given another base. */
    retargetedAt: null as string | null,
    checksStartedAt: null as string | null,
  }

  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {status})
  const homeserver = (method: string, path: string, init: RequestInit) => {
    const [, eventId] = /\/event\/(.+)$/.exec(path) ?? []
    if (eventId) {
      const event = events.get(eventId)
      return event ? json({...event, event_id: eventId}) : json({errcode: 'M_NOT_FOUND'}, 404)
    }
    const [, txn] = /\/send\/m\.room\.message\/(.+)$/.exec(path) ?? []
    if (method === 'PUT' && txn) {
      if (world.refusesMessages > 0) {
        world.refusesMessages--
        return json({errcode: 'M_LIMIT_EXCEEDED'}, 429)
      }
      const content = JSON.parse(String(init.body)) as Content
      const root = (content['m.relates_to'] as {event_id?: string} | undefined)?.event_id
      if (root && (events.get(root)?.content['m.relates_to'] as {rel_type?: string} | undefined)?.rel_type) return json({errcode: 'M_UNKNOWN', error: 'Cannot start threads from an event with a relation'}, 400)
      const known = byTxn.get(txn)
      // Synapse forgets them after a day.
      if (known && Date.now() - known.at < 24 * 60 * 60 * 1000) return json({event_id: known.id})
      const id = `$claude-${world.sent.length}`
      world.sent.push({id, body: String(content.body), content})
      byTxn.set(txn, {id, at: Date.now()})
      events.set(id, {sender: CLAUDE, type: 'm.room.message', content, origin_server_ts: Date.now()})
      return json({event_id: id})
    }
    if (path.endsWith('/upload')) return json({content_uri: 'mxc://x/picture'})
    throw new Error(`Not faked: ${method} ${path}`)
  }
  const github = (method: string, path: string, init: RequestInit) => {
    const {pull} = world
    if (world.githubError) return json({}, world.githubError)
    if (/^issues\/\d+\/events\?/.test(path)) return json(world.retargetedAt ? [{event: 'base_ref_changed', created_at: world.retargetedAt}] : [])
    if (path.startsWith('pulls?')) return json(pull && path.includes(`&head=Stvad:${pull.head.ref}&`) ? [...world.strangers, pull] : [])
    if (path.startsWith('actions/workflows/deploy.yml/runs?'))
      return json({workflow_runs: world.deploy && path.includes('head_sha=merge-commit&') ? [{conclusion: world.deploy, html_url: 'https://github.com/deploy/1'}] : []})
    if (path.startsWith('compare/merge-commit...')) return json({status: world.contained.includes('merge-commit') ? 'ahead' : 'diverged'})
    if (path.startsWith('actions/workflows/check.yml/runs?')) {
      if (!path.includes(`head_sha=${pull!.head.sha}&`)) return json({workflow_runs: []})
      const run = world.checks === 'running' ? {status: 'in_progress', conclusion: null} : {status: 'completed', conclusion: world.checks}
      return json({workflow_runs: [...world.otherRuns, {...run, head_repository: {full_name: REPOSITORY}, created_at: world.checksStartedAt ?? pull!.created_at, pull_requests: [{number: pull!.number, base: {ref: BASE_BRANCH}}]}]})
    }
    if (path.startsWith(`compare/${BASE_BRANCH}...`)) return json({files: world.files, merge_base_commit: {sha: world.base}})
    if (path.startsWith('contents/?')) return json(Object.entries(world.screenshots).map(([name, file]) => ({name, type: 'file', size: file.length})))
    if (path.startsWith('contents/')) return new Response(world.screenshots[path.slice('contents/'.length).split('?')[0]])
    const [, number, action] = /^pulls\/(\d+)(\/merge)?$/.exec(path) ?? []
    if (method === 'PUT' && action) {
      const {sha} = JSON.parse(String(init.body)) as {sha: string}
      if (world.mergedBefore) Object.assign(pull!, MERGED)
      if (world.mergeStatus !== 200) return json({}, world.mergeStatus)
      world.merges.push({sha, number})
      Object.assign(pull!, MERGED)
      return json({merged: true})
    }
    if (number) return pull && String(pull.number) === number ? json(pull) : json({}, 404)
    throw new Error(`Not faked: ${method} ${path}`)
  }

  const fakeFetch = async (url: string, init: RequestInit = {}): Promise<Response> => {
    const method = init.method ?? 'GET'
    if (url.startsWith('https://hs.x/_matrix/')) return homeserver(method, decodeURIComponent(url.slice('https://hs.x/_matrix/'.length)), init)
    const repository = `https://api.github.com/repos/${REPOSITORY}/`
    if (url.startsWith(repository)) return github(method, decodeURIComponent(url.slice(repository.length)), init)
    if (url === 'https://api.github.com/app/installations/7/access_tokens') {
      const [head, claim, signature] = String((init.headers as Record<string, string>).Authorization).replace('Bearer ', '').split('.')
      const isApp = createVerify('RSA-SHA256').update(`${head}.${claim}`).verify(APP_KEY.publicKey, signature, 'base64url')
      world.tokens++
      return isApp && JSON.parse(Buffer.from(claim, 'base64url').toString()).iss === 5 ? json({token: 'installation'}, 201) : json({}, 401)
    }
    if (url.startsWith('https://api.github.com/') && (init.headers as Record<string, string>).Authorization !== 'Bearer installation') return json({}, 401)
    if (url === 'https://task.x/fire') {
      const {text} = JSON.parse(String(init.body)) as {text: string}
      const start = world.starts.shift()
      if (start === 'no answer') throw new TypeError('Failed to fetch')
      if (start) return start
      world.briefs.push(JSON.parse(text) as Record<string, unknown>)
      return json({type: 'routine_fire', claude_code_session_url: SESSION})
    }
    throw new Error(`Not faked: ${method} ${url}`)
  }

  const env: Parameters<typeof worker.fetch>[1] & {CLAUDE_SETTINGS: string} = {
    // As Cloudflare does, the app's page for what isn't there.
    ASSETS: {fetch: async () => new Response(world.live || '<!doctype html>')}, DB: db,
    CLAUDE_SETTINGS: JSON.stringify({homeserver: 'https://hs.x', room: ROOM, claude: CLAUDE, owner: OWNER, admins: [ADMIN], friends: [FRIEND], dailyLimit}),
    CLAUDE_MATRIX_TOKEN: 'matrix', CLAUDE_TASK_URL: 'https://task.x/fire', CLAUDE_TASK_TOKEN: 'task', GITHUB_APP: JSON.stringify({id: 5, installation: 7, key: APP_KEY.privateKey}), GITHUB_WEBHOOK_SECRET: SECRET,
  }
  const post = async (path: string, body: string, headers: Record<string, string> = {}, over: object = {}) => {
    const later: Promise<unknown>[] = []
    const request = new Request(`https://achat.example${path}`, {method: 'POST', body, headers: {'content-type': 'application/json', ...headers}})
    const response = await worker.fetch(request, {...env, ...over}, {waitUntil: work => void later.push(work)})
    await Promise.all(later)
    return response
  }

  let count = 0
  const push = async (id: string, room = ROOM, over: object = {}) => {
    const response = await post('/_matrix/push/v1/notify', JSON.stringify({notification: {event_id: id, room_id: room, devices: [{app_id: APP_ID, pushkey: 'achat'}]}}), {}, over)
    if (response.status === 200 && (await response.clone().json() as {rejected: string[]}).rejected.length) throw new Error('Rejecting the device makes the homeserver forget it')
    return response.status
  }
  const put = (sender: string, content: Content, type = 'm.room.message') => {
    const id = `$event-${count++}`
    events.set(id, {sender, type, content, origin_server_ts: Date.now()})
    return id
  }
  /** Someone writes something, and the homeserver pushes it. */
  const write = async (sender: string, body: string, more: Content = {}) => {
    const id = put(sender, {msgtype: 'm.text', body, ...more})
    return {id, status: await push(id)}
  }
  const react = async (sender: string, target: string, key = '✅') => {
    const id = put(sender, {'m.relates_to': {rel_type: 'm.annotation', event_id: target, key}}, 'm.reaction')
    return {id, status: await push(id)}
  }

  const webhook = async (event: string, payload: object, signature?: string) => {
    const body = JSON.stringify(payload)
    const signed = signature ?? `sha256=${createHmac('sha256', SECRET).update(body).digest('hex')}`
    return (await post('/claude/github', body, {'x-github-event': event, 'x-hub-signature-256': signed})).status
  }
  const runId = () => (rows('SELECT id FROM claude_runs ORDER BY created_at DESC, rowid DESC')[0] as {id: string}).id
  /** The session opens a pull request, and GitHub tells us. */
  const openPull = async (over: object = {}) => {
    world.pull = {
      number: 12, user: {login: 'Stvad'}, created_at: new Date().toISOString(), title: 'Show the weekday', state: 'open', draft: false, merged_at: null, mergeable: null,
      body: '## What changed\nDates show the weekday.\n\n## Not tested\nA real iPhone.\n',
      head: {ref: `claude/ask-${runId()}`, sha: 'aaa', repo: {full_name: REPOSITORY}}, base: {ref: BASE_BRANCH}, ...over,
    }
    return webhook('pull_request', {pull_request: {number: world.pull.number}})
  }
  const finishChecks = (conclusion: 'success' | 'failure') => {
    world.checks = conclusion
    return webhook('workflow_run', {workflow_run: {pull_requests: [{number: world.pull!.number}]}})
  }

  return Object.assign(world, {
    /** GitHub says that the deploy of the merged change is over. */
    finishDeploy: (conclusion: 'success' | 'failure') => {
      world.deploy = conclusion
      return webhook('workflow_run', {action: 'completed', workflow_run: {path: '.github/workflows/deploy.yml', pull_requests: []}})
    },
    env, fakeFetch, push, put, write, react, webhook, openPull, finishChecks, runId,
    checkUp: () => worker.scheduled({cron: '7 * * * *'}, env),
    last: () => world.sent.at(-1)!,
    bodies: () => world.sent.map(({body}) => body),
  })
}
export type World = ReturnType<typeof createWorld>

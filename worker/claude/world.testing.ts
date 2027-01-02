// A homeserver, GitHub and Anthropic made of variables, and the real Worker and database between them.
import {createHash, createHmac, createVerify, generateKeyPairSync} from 'node:crypto'
import {createTestDatabase} from '../database.testing'
import {vi} from 'vitest'
import type {Approved} from '../../merge/door'
import worker from '../index'
import {connectOrders} from '../../merge/orders'
import {connectStore} from '../../merge/store'
import {connectButton} from './button'
import {openDesk} from './index'
import {APP_ID, BASE_BRANCH, REPOSITORY} from './settings'

const APP_KEY = generateKeyPairSync('rsa', {modulusLength: 1024, publicKeyEncoding: {type: 'spki', format: 'pem'}, privateKeyEncoding: {type: 'pkcs8', format: 'pem'}})
interface File {filename: string; previous_filename?: string; status?: string; additions: number; deletions: number; patch?: string | null}

/** The admin is one by settings from before only the owner approved. */
export const [ROOM, CLAUDE, OWNER, ADMIN, FRIEND, STRANGER] = ['!room:x', '@claude:x', '@owner:x', '@admin:x', '@friend:x', '@stranger:x']
const SECRET = 'webhook-secret'
/** The one for merging. */
export const PAGE = 'https://merge.example/'
type Content = Record<string, unknown>
export const MERGED = {state: 'closed', merged_at: 'now', merge_commit_sha: 'merge-commit'}
interface Sent {
  id: string
  body: string
  content: Content
}

export const SESSION = 'https://claude.ai/code/session_1'
export const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 1, 0, 0, 0, 2, 0, 8])
const blobOf = (file: Uint8Array) => createHash('sha1').update(`blob ${file.length}\0`).update(file).digest('hex')

/** A comment of the automatic reviewer as GitHub gives it (from 27 December 2026). It moves `commit_id` along with what's pushed. */
export const finding = (id: number, {priority = 1, title = 'Something is wrong', text = 'It breaks.', path = 'src/a.ts', line = 3, sha = 'aaa'} = {}) => ({
  id: 5_000 + id, user: {login: 'chatgpt-codex-connector[bot]', id: 199175422, type: 'Bot'}, path, line: null, original_line: line, original_commit_id: sha, commit_id: 'moved',
  body: `**<sub><sub>![P${priority} Badge](https://img.shields.io/badge/P${priority}-orange?style=flat)</sub></sub>  ${title}**\n\n${text}\n\nUseful? React with 👍 / 👎.\n\n<!-- codex-code-review-finding:v1 -->`,
})

/** GitHub's GraphQL, for `REVIEWS` in github.ts. Each comment is in a review of its own unless it says in which. */
const reviewsOf = (comments: object[], query: string, author: unknown) => {
  const page = (all: object[]) => ({pageInfo: {hasNextPage: all.length > 100}, nodes: all.slice(0, 100)})
  const reviews = new Map<unknown, {user: {login: string; id: number; type: string}; nodes: object[]}>()
  for (const {user, pull_request_review_id: review, ...comment} of comments as {user: {login: string; id: number; type: string}; [name: string]: unknown}[]) {
    if (query.includes('author: $author') && user.login !== author) continue
    const key = review ?? comment
    reviews.set(key, {user, nodes: [...reviews.get(key)?.nodes ?? [], {
      databaseId: comment.id, body: comment.body, path: comment.path, line: comment.line, originalLine: comment.original_line,
      originalCommit: {oid: comment.original_commit_id}, replyTo: comment.in_reply_to_id ? {databaseId: comment.in_reply_to_id} : null,
    }]})
  }
  return {data: {repository: {pullRequest: {reviews: page([...reviews.values()].map(({user, nodes}) => ({author: user.type === 'Bot' ? {databaseId: user.id} : {}, comments: page(nodes)})))}}}}
}

/** As Cloudflare has it: it also breaks off if more or less comes. */
class FixedLength extends TransformStream<Uint8Array, Uint8Array> {
  constructor(size: number) {
    let left = size
    super({
      transform: (part, out) => ((left -= part.length) < 0 ? out.error(new TypeError('More than was said')) : out.enqueue(part)),
      flush: out => { if (left) out.error(new TypeError('Less than was said')) },
    })
  }
}
Object.assign(globalThis, {FixedLengthStream: FixedLength})

export const createWorld = ({dailyLimit = 3, ownerSkipsApproval = undefined as boolean | undefined} = {}) => {
  const {db, rows} = createTestDatabase()
  let queries = 0
  const counted: typeof db = {...db, prepare: sql => { queries++; return db.prepare(sql) }}
  const events = new Map<string, {sender: string; type: string; content: Content; origin_server_ts: number; unsigned?: object}>()
  const byTxn = new Map<string, {id: string; at: number}>()
  /** The main branch before `pull` was merged, and what that changed. */
  let before = null as null | {main: string; files: File[]}
  const world = {
    joinedAt: 0,
    /** By how much the clock of somebody's homeserver is ahead. */
    ahead: {} as Record<string, number>,
    invited: new Map<string, string>(),
    rows,
    /** How many the Worker has made. Cloudflare allows 50 a call. */
    queries: () => queries,
    events,
    sent: [] as Sent[],
    /** The same with every change of a message, as people see it, in the order in which it happened. */
    said: [] as {id: string; text: string}[],
    briefs: [] as Record<string, unknown>[],
    /** The same as they were sent. */
    rawBriefs: [] as string[],
    merges: [] as {sha: string; number: string}[],
    /** Those of Claude's that are there. */
    reactions: [] as {target: string; key: string}[],
    /** All that it ever put, and whose message each said that it's for. Only with that does achat notify. */
    rung: [] as {key: string; whose: unknown}[],
    /** After how many messages the first 🔀 came. */
    mergedAfter: null as number | null,
    refusesReactions: false,
    /** Set it to have the homeserver answer every change of a message with this error. */
    refusesEdits: null as number | null,
    /** One answer for each session to start; after that, all start. */
    starts: [] as (Response | Promise<Response> | 'no answer')[],
    /** The next so many messages are refused by the homeserver. */
    refusesMessages: 0,
    pull: null as null | Record<string, unknown> & {head: {ref: string; sha: string; repo: {full_name: string}}; base: {ref: string}},
    checks: 'running' as 'running' | 'success' | 'failure' | 'skipped' | 'action_required',
    /** On lines of the pull request, the oldest first. */
    comments: [] as object[],
    /** `all but errors`: what was asked for is there, and errors too. */
    graphqlFails: false as boolean | 'all but errors',
    /** More runs for the same commit, the latest first. Those with an `event` only show up where that's asked for. */
    otherRuns: [] as {event?: string; [name: string]: unknown}[],
    files: [{filename: 'src/app/dates.ts', additions: 3, deletions: 1}] as File[],
    /** What the pull request's page shows, if that's something else. */
    onPage: null as null | File[],
    /** The branch of `pull` has all of the main branch in it. */
    hasNewestMain: false,
    screenshots: {} as Record<string, Uint8Array<ArrayBuffer>>,
    /** What else is on that branch. */
    oddEntries: [] as {name: string; type: string; size: number; sha: string}[],
    /** What the homeserver keeps, by the address after mxc://. */
    media: {} as Record<string, Uint8Array<ArrayBuffer>>,
    mergeStatus: 200,
    titles: [] as string[],
    /** Answers before `mergeStatus` applies, such as for something else merged in the same moment. */
    mergeAnswers: [] as number[],
    /** Somebody else merged it a moment before, so GitHub refuses. */
    mergedBefore: false,
    /** Newer pull requests of strangers, from the same branch. */
    strangers: [] as object[],
    /** Other pull requests, all like `pull`. */
    others: [] as {number?: number}[],
    /** What each merge says in the main branch, below its title. */
    commitWords: [] as string[],
    /** What each token that the Worker asked for may do. */
    tokens: [] as Record<string, string>[],
    /** The main branch has changed one that `pull` still has as it was. GitHub then takes a merge for a change to it. */
    hasOldWorkflow: false,
    /** Whether the owner has let our app change workflows. */
    mayChangeWorkflows: true,
    /** What's live: a commit, and all those it contains. */
    live: '' as string,
    contained: [] as string[],
    /** The latest run of the deploy workflow. `contains`: whether it has the merged change. */
    deploy: null as null | {status?: string; conclusion: string | null; contains?: boolean; sha?: string},
    /** The commit of the main branch. */
    main: 'main-0',
    /** Merging `pull` into it now has a conflict, whether or not GitHub has noticed. */
    hasConflict: false,
    /** Branches that were made to see what a merge would bring: where each began. */
    previews: new Map<string, string>(),
    /** GitHub fails to delete them. */
    keepsPreviews: false,
    /** How often GitHub fails to make such a merge. */
    failedMerges: 0,
    /** What was asked of the homeserver: method and address. */
    requested: [] as string[],
    /** Set it to have the homeserver answer everything with this error. */
    homeserverError: null as number | null,
    /** The homeserver can't say which edits a message has. */
    failsRelations: false,
    failsPosts: false,
    whileUploading: null as (() => Promise<unknown>) | null,
    /** Or none as large as what comes. */
    takesNoFile: false,
    pushRules: {override: [], underride: []} as Record<string, Record<string, unknown>[]>,
    /** It shows them, but changes none. */
    refusesRules: false,
    /** Set it to have GitHub answer everything with this error. */
    githubError: null as number | null,
    /** When the pull request was last given another base. */
    retargetedAt: null as string | null,
    retargetedBy: 'base_ref_changed',
    /** Events before that one. GitHub sends the first hundred. */
    otherEvents: 0,
    /** The page of events that GitHub answers with something that is no list. */
    oddEventsPage: null as number | null,
    checksStartedAt: null as string | null,
  }

  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {status})
  const homeserver = (method: string, path: string, init: RequestInit) => {
    if (world.homeserverError) return json({errcode: 'M_UNKNOWN'}, world.homeserverError)
    if (method === 'GET' && path.includes('/messages?')) {
      const query = new URLSearchParams(path.split('?')[1])
      const all = [...events].map(([id, event]) => ({...event, event_id: id})).reverse()
      const start = Number(query.get('from')?.slice(1) ?? 0)
      const end = start + Number(query.get('limit'))
      // Whatever `filter` says, so that nothing relies on it.
      return json({chunk: all.slice(start, end), ...(end < all.length && {end: `t${end}`})})
    }
    const [, around, limit] = /\/context\/([^?]+)\?.*limit=(\d+)/.exec(path) ?? []
    if (around) {
      const all = [...events].map(([id, event]) => ({...event, event_id: id})).reverse()
      const at = all.findIndex(({event_id: id}) => id === around)
      return json({events_before: all.slice(at + 1, at + 1 + Math.floor(Number(limit) / 2))}) // whatever `filter` says, as above
    }
    if (path === `client/v3/rooms/${ROOM}/members?membership=join`) return json({chunk: [...world.invited.keys()].map(person => ({
      type: 'm.room.member', state_key: person, sender: person, origin_server_ts: world.joinedAt, content: {membership: 'join'}, unsigned: {replaces_state: `$invite-${person}`},
    }))})
    for (const [person, sender] of world.invited) {
      const id = `$invite-${person}`
      if (path === `client/v3/rooms/${ROOM}/event/${id}`) return json({type: 'm.room.member', state_key: person, sender, event_id: id, content: {membership: 'invite'}})
    }
    if (path.startsWith('client/v3/pushrules/')) {
      if (method === 'GET') return json(world.pushRules)
      if (world.refusesRules) return json({errcode: 'M_FORBIDDEN'}, 403)
      const [, kind, id] = /global\/(\w+)\/([\w.]+)$/.exec(path)!
      world.pushRules[kind].push({rule_id: id, enabled: true, ...JSON.parse(String(init.body)) as object})
      return json({})
    }
    const [, edited] = /^client\/v1\/rooms\/.+\/relations\/(.+)\/m\.replace\?dir=f&/.exec(path) ?? []
    if (edited) return world.failsRelations ? json({errcode: 'M_UNKNOWN'}, 500) : json({chunk: [...events].map(([id, event]) => ({...event, event_id: id})).filter(({content}) => {
      const {rel_type: relation, event_id: target} = (content['m.relates_to'] ?? {}) as {rel_type?: string; event_id?: string}
      return relation === 'm.replace' && target === edited
    })})
    const [, eventId] = /\/event\/(.+)$/.exec(path) ?? []
    if (eventId) {
      const event = events.get(eventId)
      return event ? json({...event, event_id: eventId}) : json({errcode: 'M_NOT_FOUND'}, 404)
    }
    if (method === 'PUT' && path.includes('/send/m.reaction/')) {
      if (world.refusesReactions) return json({errcode: 'M_UNKNOWN'}, 500)
      const content = JSON.parse(String(init.body)) as Content
      const {event_id: target, key} = content['m.relates_to'] as {event_id: string; key: string}
      const known = byTxn.get(path)
      if (known && Date.now() - known.at < 24 * 60 * 60 * 1000) return json({event_id: known.id})
      if (world.reactions.some(one => one.target === target && one.key === key)) return json({errcode: 'M_DUPLICATE_ANNOTATION'}, 400)
      const id = `$reaction-${byTxn.size}`
      byTxn.set(path, {id, at: Date.now()})
      world.reactions.push({target, key})
      world.rung.push({key, whose: content['dev.achat.reacts_to']})
      if (key === '🔀') world.mergedAfter ??= world.sent.length
      events.set(id, {sender: CLAUDE, type: 'm.reaction', content, origin_server_ts: Date.now()})
      return json({event_id: id})
    }
    const [, about] = /\/relations\/(.+)\/m\.annotation\/m\.reaction\?/.exec(path) ?? []
    if (about) {
      const query = new URLSearchParams(path.split('?')[1])
      const all = [...events].map(([id, event]) => ({...event, event_id: id})).filter(({type, content}) => type === 'm.reaction' && (content['m.relates_to'] as {event_id?: string} | undefined)?.event_id === about).reverse()
      const start = Number(query.get('from')?.slice(1) ?? 0)
      const end = start + Number(query.get('limit'))
      return json({chunk: all.slice(start, end), ...(end < all.length && {next_batch: `r${end}`})})
    }
    const [, takenBack] = /\/redact\/([^/]+)\//.exec(path) ?? []
    if (takenBack) {
      const event = events.get(takenBack)!
      if (event.sender !== CLAUDE) return json({errcode: 'M_FORBIDDEN'}, 403)
      const {event_id: target, key} = event.content['m.relates_to'] as {event_id: string; key: string}
      world.reactions = world.reactions.filter(one => one.target !== target || one.key !== key)
      event.content = {}
      return json({event_id: '$redaction'})
    }
    const [, txn] = /\/send\/m\.room\.message\/(.+)$/.exec(path) ?? []
    if (method === 'PUT' && txn) {
      if (world.refusesMessages > 0) {
        world.refusesMessages--
        return json({errcode: 'M_LIMIT_EXCEEDED'}, 429)
      }
      const content = JSON.parse(String(init.body)) as Content
      const {rel_type: relation, event_id: root} = (content['m.relates_to'] ?? {}) as {rel_type?: string; event_id?: string}
      if (relation === 'm.replace' && world.refusesEdits) return json({errcode: 'M_TOO_LARGE'}, world.refusesEdits)
      const known = byTxn.get(txn)
      // Synapse forgets them after a day.
      if (known && Date.now() - known.at < 24 * 60 * 60 * 1000) return json({event_id: known.id})
      if (relation === 'm.replace') {
        byTxn.set(txn, {id: '$edit', at: Date.now()})
        events.get(root!)!.unsigned = {'m.relations': {'m.replace': {content, origin_server_ts: Date.now()}}}
        world.said.push({id: root!, text: String((content['m.new_content'] as Content).body)})
        return json({event_id: '$edit'})
      }
      if (root && (events.get(root)?.content['m.relates_to'] as {rel_type?: string} | undefined)?.rel_type) return json({errcode: 'M_UNKNOWN', error: 'Cannot start threads from an event with a relation'}, 400)
      if (world.failsPosts) return json({errcode: 'M_UNKNOWN'}, 500)
      const id = `$claude-${world.sent.length}`
      world.sent.push({id, body: String(content.body), content})
      world.said.push({id, text: String(content.body)})
      byTxn.set(txn, {id, at: Date.now()})
      events.set(id, {sender: CLAUDE, type: 'm.room.message', content, origin_server_ts: Date.now()})
      return json({event_id: id})
    }
    const [, address] = /^client\/v1\/media\/download\/(.+)$/.exec(path) ?? []
    if (address) return address in world.media ? new Response(world.media[address], {headers: {'content-type': 'text/html'}}) : json({errcode: 'M_NOT_FOUND'}, 404)
    if (path.endsWith('/upload') && world.takesNoFile) return json({errcode: 'M_TOO_LARGE'}, 413)
    if (path.endsWith('/upload') && init.body instanceof ReadableStream) return new Response(init.body).bytes().then(async file => {
      await world.whileUploading?.()
      const address = `x/file${Object.keys(world.media).length}`
      world.media[address] = file
      return json({content_uri: `mxc://${address}`})
    })
    if (path.endsWith('/upload')) return json({content_uri: 'mxc://x/picture'})
    throw new Error(`Not faked: ${method} ${path}`)
  }
  /** Where the page that `path` asks for begins and ends. */
  const rangeOf = (path: string): [number, number] => {
    const asked = new URLSearchParams(path.split('?')[1])
    const [size, page] = [Number(asked.get('per_page')), Number(asked.get('page'))]
    return [(page - 1) * size, page * size]
  }
  const github = (method: string, path: string, init: RequestInit) => {
    const {pull} = world
    /** What merging `pull` into that commit of the main branch would change. */
    const changesTo = (main?: string) => (main === world.main ? world.files : main === before?.main ? before?.files : undefined)
    if (world.githubError) return json({}, world.githubError)
    if (/^issues\/\d+\/events\?/.test(path)) return json(path.endsWith(`&page=${world.oddEventsPage}`) ? {} : [...Array.from({length: world.otherEvents}, () => ({event: 'labeled', created_at: '2026-12-25T00:00:00Z'})), ...world.retargetedAt ? [{event: world.retargetedBy, created_at: world.retargetedAt}] : []].slice(...rangeOf(path)))
    if (path.startsWith('pulls?')) return json([...world.strangers, ...world.others, ...pull ? [{...pull, mergeable: undefined}] : []])
    if (path.startsWith('actions/workflows/deploy.yml/runs?')) {
      const {contains = true, sha = contains ? 'deployed' : 'before', ...run} = world.deploy ?? {}
      return json({workflow_runs: world.deploy ? [{status: 'completed', ...run, head_sha: sha, html_url: 'https://github.com/deploy/1'}] : []})
    }
    if (path === 'compare/merge-commit...deployed') return json({status: 'ahead'})
    if (path === 'compare/merge-commit...before') return json({status: 'behind'})
    // It doesn't know every commit that somebody deployed by hand.
    if (path.startsWith('compare/merge-commit...')) return world.contained.includes('merge-commit') ? json({status: 'ahead'}) : json({}, 404)
    if (path.startsWith('actions/workflows/check.yml/runs?')) {
      if (!path.includes(`head_sha=${pull!.head.sha}&`)) return json({workflow_runs: []})
      const run = world.checks === 'running' ? {status: 'in_progress', conclusion: null} : {status: 'completed', conclusion: world.checks, html_url: 'https://github.com/checks/1'}
      return json({workflow_runs: [...world.otherRuns.filter(({event = 'pull_request'}) => path.includes(`?event=${event}&`) || !path.includes('event=')), {...run, head_repository: {full_name: REPOSITORY}, created_at: world.checksStartedAt ?? pull!.created_at, pull_requests: [pull!, ...world.others].map(({number}) => ({number, base: {ref: BASE_BRANCH}}))}]})
    }
    // GitHub's own prepared merge isn't faked: it keeps showing an old one after the main branch has moved.
    if (path === `commits/${BASE_BRANCH}`) return json({sha: world.main})
    if (path === 'git/refs' && method === 'POST') {
      const {ref, sha} = JSON.parse(String(init.body)) as {ref: string; sha: string}
      if (world.previews.has(ref)) return json({message: 'Reference already exists'}, 422)
      world.previews.set(ref, sha)
      return json({ref}, 201)
    }
    if (path.startsWith('git/refs/heads/')) {
      const isThere = world.keepsPreviews || world.previews.delete(path.slice('git/'.length))
      return isThere && !world.keepsPreviews ? new Response(null, {status: 204}) : json({}, 502)
    }
    if (path === 'merges' && method === 'POST') {
      const {base, head, commit_message: words} = JSON.parse(String(init.body)) as {base: string; head: string; commit_message: string}
      if (/#\d/.test(words)) world.otherEvents++ // GitHub notes at a pull request that a commit names it
      if (world.failedMerges > 0) {
        world.failedMerges--
        return json({}, 502)
      }
      if (world.hasConflict || pull!.mergeable === false) return json({message: 'Merge conflict'}, 409)
      return changesTo(world.previews.get(`refs/heads/${base}`))?.length ? json({sha: 'preview', parents: [{sha: world.previews.get(`refs/heads/${base}`)}, {sha: head}]}, 201) : new Response(null, {status: 204})
    }
    if (path === `compare/${world.main}...${world.main}`) return json({files: []})
    if (path === `compare/${pull?.head.sha}...${world.main}`) return json({status: world.files.length ? 'diverged' : 'ahead'})
    if (path === 'git/matching-refs/heads/claude-preview/') return json([...world.previews.keys()].map(ref => ({ref})))
    const [, base] = new RegExp(`^compare/(.+)[.]{3}(preview|${pull?.head.sha})$`).exec(path) ?? []
    const files = changesTo(base)
    if (files) return json({merge_base_commit: {sha: world.hasNewestMain ? base : 'older'}, files: (path.endsWith('...preview') ? files : world.onPage ?? files).map(file => ({status: 'modified', patch: `@@ -1 +1 @@\n+${file.filename}`, sha: 'blob', ...file}))})
    if (path.startsWith('contents/?')) return json([...world.oddEntries, ...Object.entries(world.screenshots).map(([name, file]) => ({name, type: 'file', size: file.length, sha: blobOf(file)}))])
    if (path.startsWith('git/blobs/')) return new Response(Object.values(world.screenshots).find(file => blobOf(file) === path.slice('git/blobs/'.length)))
    const [, number, action] = /^pulls\/(\d+)(\/merge)?$/.exec(path) ?? []
    if (method === 'PUT' && action) {
      const {sha, merge_method: method_, commit_title: title, commit_message: words} = JSON.parse(String(init.body)) as {sha: string; merge_method: string; commit_title: string; commit_message: string}
      const isWide = (init.headers as Record<string, string>).Authorization === 'Bearer installation-workflows'
      const workflow = world.files.find(({filename, previous_filename: before}) => [filename, before].some(name => name?.startsWith('.github/workflows/')))
      if ((workflow || world.hasOldWorkflow) && !isWide) return json({message: `refusing to allow a GitHub App to create or update workflow \`${workflow?.filename ?? '.github/workflows/check.yml'}\` without \`workflows\` permission`}, 403)
      if (!workflow && !world.hasOldWorkflow && isWide) throw new Error('This needs no such token')
      if (method_ !== 'squash') throw new Error('A session’s own commits must not get into the main branch')
      world.titles.push(title)
      world.commitWords.push(words)
      if (world.mergedBefore) Object.assign(pull!, MERGED)
      const answer = world.mergeAnswers.shift()
      if (answer) return json({}, answer)
      if (world.mergeStatus !== 200) return json({}, world.mergeStatus)
      if (pull!.merged_at) return json({message: 'Pull Request is not mergeable'}, 405)
      world.merges.push({sha, number})
      Object.assign(pull!, MERGED)
      before = {main: world.main, files: world.files}
      Object.assign(world, {main: `${world.main}-merged`, files: []})
      return json({merged: true})
    }
    if (number) {
      const one = [pull, ...world.others].find(other => String(other?.number) === number)
      return one ? json(one) : json({}, 404)
    }
    throw new Error(`Not faked: ${method} ${path}`)
  }

  const fakeFetch = async (url: string, init: RequestInit = {}): Promise<Response> => {
    const method = init.method ?? 'GET'
    if (url.startsWith('https://hs.x/')) world.requested.push(`${method} ${url}`)
    if (url.startsWith('https://hs.x/_matrix/')) return homeserver(method, decodeURIComponent(url.slice('https://hs.x/_matrix/'.length)), init)
    const repository = `https://api.github.com/repos/${REPOSITORY}/`
    if (url.startsWith(repository)) return github(method, decodeURIComponent(url.slice(repository.length)), init)
    if (url === 'https://api.github.com/app/installations/7/access_tokens') {
      const [head, claim, signature] = String((init.headers as Record<string, string>).Authorization).replace('Bearer ', '').split('.')
      const isApp = createVerify('RSA-SHA256').update(`${head}.${claim}`).verify(APP_KEY.publicKey, signature, 'base64url')
      if (!isApp || JSON.parse(Buffer.from(claim, 'base64url').toString()).iss !== 5) return json({}, 401)
      const {permissions, repositories} = JSON.parse(String(init.body)) as {permissions: Record<string, string>; repositories?: string[]}
      // Without that it would be for every repository that the app is ever let into.
      if (repositories?.join() !== 'achat') return json({message: 'There is at least one repository that does not exist or is not accessible to the parent installation.'}, 422)
      if (permissions.workflows && !world.mayChangeWorkflows) return json({message: 'The permissions requested are not granted to this installation.'}, 422)
      world.tokens.push(permissions)
      return json({token: permissions.workflows ? 'installation-workflows' : 'installation'}, 201)
    }
    if (url.startsWith('https://api.github.com/') && (init.headers as Record<string, string>).Authorization !== 'Bearer installation') return json({}, 401)
    if (url === 'https://api.github.com/graphql') {
      const {query, variables} = JSON.parse(String(init.body)) as {query: string; variables: {number?: number; author?: string}}
      if (world.githubError) return json({}, world.githubError)
      // It answers so to what it can't find, and to its own failures.
      if (world.graphqlFails === true || variables.number !== world.pull?.number) return json({data: {repository: {pullRequest: null}}, errors: [{message: 'Something went wrong'}]})
      return json({...reviewsOf(world.comments, query, variables.author), ...(world.graphqlFails && {errors: [{message: 'Something went wrong'}]})})
    }
    if (url === 'https://task.x/fire') {
      const {text} = JSON.parse(String(init.body)) as {text: string}
      const start = world.starts.shift()
      if (start === 'no answer') throw new TypeError('Failed to fetch')
      if (start) return start
      world.rawBriefs.push(text)
      world.briefs.push(JSON.parse(text) as Record<string, unknown>)
      return json({type: 'routine_fire', claude_code_session_url: SESSION})
    }
    throw new Error(`Not faked: ${method} ${url}`)
  }

  const env: Parameters<typeof worker.fetch>[1] & {CLAUDE_SETTINGS: string} = {
    // As Cloudflare does, the app's page for what isn't there.
    ASSETS: {fetch: async () => new Response(world.live || '<!doctype html>')}, DB: counted,
    CLAUDE_SETTINGS: JSON.stringify({homeserver: 'https://hs.x', room: ROOM, claude: CLAUDE, owner: OWNER, admins: [ADMIN], dailyLimit, ownerSkipsApproval}),
    CLAUDE_MATRIX_TOKEN: 'matrix', CLAUDE_TASK_URL: 'https://task.x/fire', CLAUDE_TASK_TOKEN: 'task', GITHUB_APP: JSON.stringify({id: 5, installation: 7, key: APP_KEY.privateKey}), GITHUB_WEBHOOK_SECRET: SECRET, MERGE_PAGE: PAGE,
  }
  const post = async (path: string, body: string | Uint8Array<ArrayBuffer>, headers: Record<string, string> = {}, over: object = {}) => {
    const later: Promise<unknown>[] = []
    const request = new Request(`https://achat.example${path}`, {method: 'POST', body, headers: {'content-type': 'application/json', ...headers}})
    const response = await worker.fetch(request, {...env, ...over}, {waitUntil: work => void later.push(work)})
    await Promise.all(later)
    return response
  }

  /** The session of the latest request calls. Our answer, or the status if it's an error. */
  const session = async (report: object = {}): Promise<unknown> => {
    const response = await post('/claude/session', JSON.stringify({key: world.briefs.at(-1)!.chat_key, seen: 0, state: 'listening', ...report}))
    return response.ok ? response.json() : response.status
  }

  /** The session of the latest request hands in the code of an extension. Gives what it says of it with its words, or the status if it's refused. */
  const handIn = async (code: string, {key = world.briefs.at(-1)!.chat_key as string, size = Buffer.byteLength(code), hash = createHash('sha256').update(code).digest('hex')} = {}) => {
    const response = await post('/claude/extension/new', code, {authorization: `Bearer ${key}`, 'achat-size': String(size), 'achat-hash': hash})
    return response.ok ? {...await response.json() as {id: number}, size, start: code.slice(0, 100)} : response.status
  }
  /** The same with a picture of it. */
  const handInPicture = async (picture: Uint8Array<ArrayBuffer>, {key = world.briefs.at(-1)!.chat_key as string, size = picture.length} = {}) => {
    const response = await post('/claude/extension/picture/new', picture, {authorization: `Bearer ${key}`, 'achat-size': String(size)})
    return response.ok ? {...await response.json() as {id: number}, size, hash: createHash('sha256').update(picture).digest('hex'), w: 390, h: 844} : response.status
  }
  /** It asks for one. */
  const extension = (id: unknown, key = world.briefs.at(-1)!.chat_key) => post('/claude/extension', JSON.stringify({key, extension: id}))

  /** The session of the latest request asks for a picture. */
  const picture = (id: unknown, key = world.briefs.at(-1)!.chat_key) => post('/claude/picture', JSON.stringify({key, picture: id}))

  let count = 0
  const push = async (id: string, room = ROOM, over: object = {}) => {
    const response = await post('/_matrix/push/v1/notify', JSON.stringify({notification: {event_id: id, room_id: room, devices: [{app_id: APP_ID, pushkey: 'achat'}]}}), {}, over)
    if (response.status === 200 && (await response.clone().json() as {rejected: string[]}).rejected.length) throw new Error('Rejecting the device makes the homeserver forget it')
    return response.status
  }
  const put = (sender: string, content: Content, type = 'm.room.message') => {
    const id = `$event-${count++}`
    events.set(id, {sender, type, content, origin_server_ts: Date.now() + (world.ahead[sender] ?? 0)})
    return id
  }
  /** Someone writes something, and the homeserver pushes it. */
  const write = async (sender: string, body: string, more: Content = {}) => {
    const id = put(sender, {msgtype: 'm.text', body, ...more})
    return {id, status: await push(id)}
  }
  /** Someone changes a message, and the homeserver pushes that. As there, only an edit by its sender shows. */
  const edit = async (sender: string, target: string, content: Content) => {
    const edited = {'m.new_content': content, ...content, 'm.relates_to': {rel_type: 'm.replace', event_id: target}}
    const id = put(sender, edited)
    const event = events.get(target)
    if (event?.sender === sender) event.unsigned = {'m.relations': {'m.replace': {content: edited, origin_server_ts: Date.now()}}}
    return {id, status: await push(id)}
  }
  const react = async (sender: string, target: string, key = '✅') => {
    const id = put(sender, {'m.relates_to': {rel_type: 'm.annotation', event_id: target, key}}, 'm.reaction')
    return {id, status: await push(id)}
  }

  const button = () => connectButton(openDesk(env)!)
  /** What there is to sign now on the page for merging. Null if there's nothing. */
  const openPage = async (number = world.pull!.number as number) => (await button().show(number))?.approve ?? null
  /** The owner signs with a passkey: that, or what the page shows now. What the page tells them if it wasn't merged or kept.
   *  That a signature is needed for this, merge/door.test.ts checks. */
  let signatures = 0
  const sign = async (approved?: Approved, device = 'iPhone'): Promise<string | null> => {
    const approve = approved ?? await openPage()
    if (!approve) return 'nothing to sign'
    rows(`INSERT INTO merge_passkeys (id, key, name, added_at) VALUES ('id-${device}', 'key', '${device}', 0) ON CONFLICT DO NOTHING RETURNING id`)
    // As merge/door.ts and the page do it for somebody who stays on the page and reads what comes of it.
    const [store, main, now] = [connectStore(db), button(), Date.now()]
    const row = (await store.use(`once-${signatures++}`, now, now, {approved: approve, passkey: `id-${device}`}))!
    const why = await main.merge(approve, {id: `id-${device}`, name: device}, connectOrders({db, main, now}).orderOf(row, false)).catch(async (error: unknown) => {
      await store.release(row)
      throw error
    })
    await store.end(row, why, now)
    await store.heard(row.once, now)
    const {ended_at: ended, words} = (await store.approval(row.once))!
    if (ended === null) throw new Error('Somebody else has it now')
    return words
  }

  const webhook = async (event: string, payload: object, signature?: string) => {
    vi.setSystemTime(Date.now() + 1) // no two calls come at the same moment, and our transactions rely on that
    const body = JSON.stringify(payload)
    const signed = signature ?? `sha256=${createHmac('sha256', SECRET).update(body).digest('hex')}`
    return (await post('/claude/github', body, {'x-github-event': event, 'x-hub-signature-256': signed})).status
  }
  const runId = () => (rows('SELECT id FROM claude_runs ORDER BY created_at DESC, rowid DESC')[0] as {id: string}).id
  /** The session opens a pull request, and GitHub tells us. */
  const openPull = async (over: object = {}) => {
    const {head} = over as {head?: {ref: string; sha: string; repo: {full_name: string}}}
    world.pull = {
      number: 12, user: {login: 'Stvad'}, created_at: new Date().toISOString(), title: 'Show the weekday', state: 'open', draft: false, merged_at: null, mergeable: null, merge_commit_sha: 'from an older main',
      body: '## What changed\nDates show the weekday.\n\n## Not tested\nA real iPhone.\n',
      base: {ref: BASE_BRANCH}, ...over, head: head ? {...head} : {ref: `claude/ask-${runId()}`, sha: 'aaa', repo: {full_name: REPOSITORY}},
    }
    return webhook('pull_request', {pull_request: {number: world.pull.number}})
  }
  const finishChecks = (conclusion: 'success' | 'failure') => {
    world.checks = conclusion
    return webhook('workflow_run', {workflow_run: {pull_requests: [{number: world.pull!.number}]}})
  }

  return Object.assign(world, {
    /** GitHub says that the deploy of the merged change is over. */
    finishDeploy: (conclusion: string) => {
      world.deploy = {conclusion}
      return webhook('workflow_run', {action: 'completed', workflow_run: {path: '.github/workflows/deploy.yml', pull_requests: []}})
    },
    /** What people see of a message, after any edits. */
    shown: (id: string) => {
      const {content, unsigned} = events.get(id)!
      const edit = (unsigned as {'m.relations': {'m.replace': {content: {'m.new_content': Content}}}} | undefined)?.['m.relations']['m.replace'].content['m.new_content']
      return String((edit ?? content).body)
    },
    env, fakeFetch, post, session, picture, handIn, handInPicture, extension, push, put, write, edit, react, button, openPage, sign, webhook, openPull, finishChecks, runId,
    checkUp: () => worker.scheduled({cron: '7 * * * *'}, env),
    /** What happens every minute. */
    nextMinute: () => {
      vi.setSystemTime(Date.now() + 60_000)
      return worker.scheduled({cron: '* * * * *'}, env).catch(() => {}) // reminders lack their key here
    },
    /** Somebody pushes to the main branch, which starts the deploy workflow. */
    pushToMain: (sha: string) => {
      world.main = sha
      return webhook('workflow_run', {action: 'requested', workflow_run: {path: '.github/workflows/deploy.yml', pull_requests: []}})
    },
    last: () => world.sent.at(-1)!,
    /** How far Claude shows a thread's newest change to be. */
    marks: (id: string) => world.reactions.filter(({target, key}) => target === id && key !== '👀').map(({key}) => key).join(''),
    bodies: () => world.sent.map(({body}) => body),
  })
}
export type World = ReturnType<typeof createWorld>

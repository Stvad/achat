// What Claude's part of the Worker asks of GitHub, and how it knows a webhook really comes from there.
import type {Tokens} from './app'
import {sha256} from './hash'
import {fields, type Fields} from './matrix'
import {BASE_BRANCH, ENGINE_BRANCH, REPOSITORY} from './settings'

export interface Pull {
  number: number
  title: string
  body: string
  branch: string
  sha: string
  /** Into our main branch, from this repository and not a fork, and opened with the account that the
   *  sessions work with, or by the workflow that updates the engine. The repository is public: strangers can open
   *  pull requests too. */
  isOurs: boolean
  draft: boolean
  state: 'open' | 'closed' | 'merged'
  mergeCommit: string
  /** As far as GitHub knows. It doesn't always look again when the main branch has moved. */
  conflicts: boolean
  createdAt: string
}
/** `url`: where to read about them. */
export interface Checks {
  state: 'passed' | 'failed' | 'running'
  url: string
}
export interface ChangedFile {
  path: string
  added: number
  removed: number
  isNew: boolean
  /** The lines it adds and removes. Null if GitHub doesn't show them: a picture, or too much. */
  lines: string[] | null
}
export interface Changes {
  /** The commit of the main branch that it was looked up with. */
  main: string
  count: number
  /** Stands for all of it, whatever else happens on the main branch. */
  fingerprint: string
  /** A renamed file is in here twice: gone from its old place, and new in the other. */
  files: ChangedFile[]
  /** GitHub lists at most 300 files, so a change can touch more than `files` says. */
  complete: boolean
  /** Whether all of it is on the pull request's page at GitHub. That compares branches, which can leave out
   *  part of what a merge brings: a branch with an odd history can undo what others did, unseen. */
  isOnPage: boolean
  /** It has to go in as one commit: one of its own says something that GitHub obeys, or GitHub doesn't list them all. */
  asOne: boolean
}
/** Something important that the automatic reviewer found. All of it is somebody else's words. */
export interface Finding {
  id: number
  /** The commit it looked at. */
  sha: string
  path: string
  line: number | null
  words: string
}
/** `not allowed`: that takes the permission to change workflows. */
export type Merge = 'merged' | 'changed' | 'refused' | 'not allowed'

export interface GitHub {
  pull(number: number): Promise<Pull | null>
  /** Those that something happened with lately, open or not, the latest first. Whether they have conflicts isn't in there. */
  recentPulls(): Promise<Pull[]>
  checks(pull: Pull): Promise<Checks>
  /** The commit that the main branch is at. */
  mainCommit(): Promise<string>
  /** What merging would change on the main branch as it is now. */
  changes(pull: Pick<Pull, 'number' | 'sha'>): Promise<Changes | 'conflict'>
  /** `isApproved`: with the owner's passkey. Only then `mayChangeWorkflows` can be true. That takes a token of its own,
   *  and so some time, so then `counts` is asked right before merging: whether it's all as it was approved. */
  merge(pull: Pull, how: {isApproved: boolean; mayChangeWorkflows: boolean; asOne: boolean; counts: () => Promise<boolean>}): Promise<Merge>
  /** Whether `sha` has everything that `earlier` had. */
  contains(sha: string, earlier: string): Promise<boolean>
  /** Removes what's left of `changes` that were cut off. */
  tidy(now: number): Promise<void>
  /** The latest deploy, unless it's over and worked, or did nothing. */
  unfinishedDeploy(): Promise<{sha: string; url: string; failed: boolean} | null>
  /** The oldest first. Null if the reviewer wrote more than we read. */
  findings(number: number): Promise<Finding[] | null>
  /** `blob` changes when what's in it does. */
  screenshots(branch: string): Promise<{name: string; blob: string; read(): Promise<Uint8Array<ArrayBuffer>>}[]>
}

const TIMEOUT = 20_000
const LISTED_FILES = 300
const MAX_SCREENSHOTS = 4
const MAX_SCREENSHOT = 3_000_000
const PAGE = 100
const MAX_EVENT_PAGES = 5
const CHECKS = 'check.yml'
const DEPLOY = 'deploy.yml'
const [OWNER] = REPOSITORY.split('/')
/** Who a workflow is when it uses the token that GitHub gives it (https://api.github.com/users/github-actions%5Bbot%5D). */
const ROBOT = {id: 41898282, login: 'github-actions[bot]'}
/** The account of the automatic reviewer at GitHub (https://api.github.com/users/chatgpt-codex-connector%5Bbot%5D). Its
 *  comments are asked for by name, and names can be taken by others, so the number has to fit too. */
const REVIEWER = {id: 199175422, login: 'chatgpt-codex-connector[bot]'}
/** What only that account wrote, the oldest first. The repository is public, and among everybody's comments a stranger
 *  could hide some, or change what we say by writing and deleting. */
const REVIEWS = `query ($owner: String!, $name: String!, $number: Int!, $author: String!) {
  repository(owner: $owner, name: $name) { pullRequest(number: $number) { reviews(first: 100, author: $author) {
    pageInfo { hasNextPage }
    nodes { author { ... on Bot { databaseId } } comments(first: 100) {
      pageInfo { hasNextPage }
      nodes { databaseId body path line originalLine originalCommit { oid } replyTo { databaseId } }
    } }
  } } }
}`
/** How it begins what it found, by how important that is. */
const KNOWN = /^\*\*<sub><sub>!\[P\d Badge\]/
/** How it begins what it takes for important. What follows on that line is the title. */
const IMPORTANT = /^\*\*<sub><sub>!\[P[01] Badge\]\([^)\s]*\)<\/sub><\/sub>[ \t]*(\S.*?)\*\*\s*/
const PREVIEWS = 'claude-preview/'
/** With one of these in any commit of a push, GitHub starts no workflow for it, and so no deploy
 *  (https://docs.github.com/actions/how-tos/manage-workflow-runs/skip-workflow-runs, and on “any” docs/decisions/0008-deploying.md). */
const OBEYED = /\[(skip ci|ci skip|no ci|skip actions|actions skip)\]|skip-checks\s*:/i
const MANY_MINUTES = 15 * 60 * 1000

const list = (value: unknown): Fields[] => (Array.isArray(value) ? value.map(fields) : [])
const text = (value: unknown) => (typeof value === 'string' ? value : '')
/** One of GraphQL's. */
const pageOf = (value: unknown) => ({nodes: list(fields(value).nodes), hasMore: fields(fields(value).pageInfo).hasNextPage !== false})

/** Whether `page` has every stretch of `merged`, with the lines around it: between others, the same line can do something else, and the
 *  page may compare with a commit that was never the whole of the main branch. It may have more: what's in the main branch by now. */
const hasAll = (page: Fields[], merged: Fields[]): boolean => merged.every(file => {
  const shown = page.find(({filename}) => filename === file.filename)
  const [stretches, left] = [stretchesOf(file), shown && stretchesOf(shown)]
  if (!shown || shown.status !== file.status || shown.previous_filename !== file.previous_filename) return false
  // Without lines, as for a picture, only what it becomes can be compared, and that's all there is to it if it wasn't there, or is gone.
  if (!stretches || !left) return !stretches && !left && shown.sha === file.sha && ['added', 'removed'].includes(text(file.status))
  return stretches.every(stretch => {
    const at = left.indexOf(stretch)
    return at >= 0 && left.splice(at, 1)
  })
})

/** Without the numbers of their lines. */
const stretchesOf = ({patch}: Fields) => (typeof patch === 'string' ? patch.split(/^(?=@@ )/m).map(stretch => stretch.replace(/^@@ [^@]*@@/, '').replace(/\n$/, '')) : null)
const linesOf = ({patch}: Fields) => (typeof patch === 'string' ? patch.split('\n').filter(line => /^[+-]/.test(line)) : null)

const toPull = (pull: Fields): Pull => {
  const [head, base, by] = [fields(pull.head), fields(pull.base), fields(pull.user)]
  const isEngineUpdate = by.id === ROBOT.id && by.login === ROBOT.login && head.ref === ENGINE_BRANCH
  return {
    number: Number(pull.number), title: text(pull.title), body: text(pull.body),
    branch: text(head.ref), sha: text(head.sha),
    isOurs: base.ref === BASE_BRANCH && fields(head.repo).full_name === REPOSITORY && (by.login === OWNER || isEngineUpdate),
    draft: pull.draft === true,
    state: pull.merged_at ? 'merged' : pull.state === 'open' ? 'open' : 'closed',
    mergeCommit: text(pull.merge_commit_sha),
    conflicts: pull.mergeable === false,
    createdAt: text(pull.created_at),
  }
}

export const connectGitHub = (tokens: Tokens, api: string): GitHub => {
  const request = async (path: string, init: RequestInit = {}, accept = 'application/vnd.github+json', token?: string) =>
    fetch(`${api}/${path}`, {
      ...init, signal: AbortSignal.timeout(TIMEOUT),
      headers: {Authorization: `Bearer ${token ?? await tokens.everyday()}`, Accept: accept, 'User-Agent': 'achat', 'X-GitHub-Api-Version': '2022-11-28'},
    })
  const call = (path: string, init?: RequestInit, accept?: string, token?: string) => request(`repos/${REPOSITORY}/${path}`, init, accept, token)
  const failure = (path: string, status: number) => new Error(`GitHub answered ${status} to ${path}`)
  /** Null when there's no such thing. Or when the token may not see it: GitHub doesn't tell the difference. */
  const find = async (path: string): Promise<unknown> => {
    const response = await call(path)
    if (response.status === 404) return null
    if (!response.ok) throw failure(path, response.status)
    return response.json()
  }
  const read = async (path: string): Promise<unknown> => await find(path) ?? Promise.reject(failure(path, 404))

  const mainCommit = async () => text(fields(await read(`commits/${BASE_BRANCH}`)).sha)
  const contains = async (sha: string, earlier: string) => ['ahead', 'identical'].includes(text(fields(await find(`compare/${earlier}...${sha}`)).status))
  const write = async (method: string, path: string, body?: object, also: number[] = []): Promise<Response> => {
    const response = await call(path, {method, body: body && JSON.stringify(body)})
    if (!response.ok && !also.includes(response.status)) throw failure(path, response.status)
    return response
  }

  /** What happened to a pull request. They come oldest first, so without the last page the latest change of base
   *  may be missing. Null if there are more than we read. */
  const eventsOf = async (number: number): Promise<Fields[] | null> => {
    const events: Fields[] = []
    for (let page = 1; page <= MAX_EVENT_PAGES; page++) {
      const found = await read(`issues/${number}/events?per_page=${PAGE}&page=${page}`)
      if (!Array.isArray(found)) throw new Error(`GitHub didn’t list the events of #${number}`)
      events.push(...list(found))
      if (found.length < PAGE) return events
    }
    return null
  }

  let unfinishedDeploy: ReturnType<GitHub['unfinishedDeploy']> | undefined // the same for every request

  return {
    pull: async number => {
      const found = await find(`pulls/${number}`)
      return found === null ? null : toPull(fields(found))
    },
    recentPulls: async () => list(await read(`pulls?state=all&base=${BASE_BRANCH}&sort=updated&direction=desc&per_page=50`)).map(toPull),
    // The workflow's own runs, not commit statuses: anyone who can push can set those. They test the
    // commit merged into the base of that moment, which a run doesn't record: `pull_requests` says how
    // things are now. So only runs since this pull request last got a base count.
    checks: async ({number, sha, createdAt}) => {
      const [{workflow_runs: runs}, events] = await Promise.all([
        read(`actions/workflows/${CHECKS}/runs?event=pull_request&head_sha=${sha}&per_page=20`).then(fields),
        eventsOf(number),
      ])
      if (!events) return {state: 'running', url: ''}
      const since = events.filter(({event}) => event === 'base_ref_changed' || event === 'automatic_base_change_succeeded').map(event => text(event.created_at)).reduce((a, b) => (a > b ? a : b), createdAt)
      const latest = list(runs).find(run => {
        const pulls = list(run.pull_requests)
        // Skipped is what it is for a draft. Once that's ready, another one comes, if there wasn't one before.
        return run.conclusion !== 'skipped' && text(run.created_at) >= since && fields(run.head_repository).full_name === REPOSITORY && pulls.some(pull => pull.number === number) && pulls.every(pull => fields(pull.base).ref === BASE_BRANCH)
      })
      // One that GitHub's own token caused waits for somebody to let it run, and GitHub calls that completed, too.
      const isOver = latest?.status === 'completed' && latest.conclusion !== 'action_required'
      return {state: !isOver ? 'running' : latest.conclusion === 'success' ? 'passed' : 'failed', url: text(latest?.html_url)}
    },
    mainCommit,
    // From a merge that we make for this, not by comparing branches: branches can have a history that makes
    // such a comparison leave out part of what a merge brings. GitHub prepares one too, but goes on showing
    // an old one after the main branch has moved (measured 2026-12-26), and then there was no result, and
    // no way to approve.
    changes: async ({number, sha}) => {
      const main = await mainCommit()
      // One for each look, because several come at once. When it was made is for `tidy`.
      const branch = `${PREVIEWS}${number}-${Date.now()}-${crypto.randomUUID().slice(0, 8)}`
      await write('POST', 'git/refs', {ref: `refs/heads/${branch}`, sha: main})
      try {
        // Without a # before the number: GitHub would add an event to the pull request at each look.
        const merged = await write('POST', 'merges', {base: branch, head: sha, commit_message: `See what pull request ${number} would change`}, [204, 409])
        if (merged.status === 409) return 'conflict'
        const isInMain = merged.status === 204 && await contains(main, sha)
        const {sha: preview, parents} = isInMain ? {sha: main, parents: [{sha: main}, {sha}]} : fields(await merged.json().catch(() => null))
        // Any session can push to that branch.
        if (list(parents).map(parent => parent.sha).join() !== [main, sha].join()) throw new Error('Something else got into the preview of a merge')
        const [compared, page] = (await Promise.all([text(preview), sha].map(head => read(`compare/${main}...${head}`)))).map(fields)
        const [files, commits] = [list(compared.files), list(page.commits)]
        return {
          main,
          fingerprint: await sha256(JSON.stringify(files.map(file => [file.filename, file.previous_filename, file.status, linesOf(file) ?? file.sha]))),
          count: files.length,
          files: files.flatMap(file => {
            const [added, removed, before] = [Number(file.additions), Number(file.deletions), text(file.previous_filename)]
            const change = {path: text(file.filename), added, removed, isNew: file.status === 'added' || before !== '', lines: linesOf(file)}
            return before ? [{path: before, added: 0, removed: 1, isNew: false, lines: []}, change] : [change]
          }),
          complete: files.length < LISTED_FILES,
          isOnPage: fields(page.merge_base_commit).sha === main || hasAll(list(page.files), files),
          asOne: commits.length !== page.total_commits || commits.some(({commit}) => OBEYED.test(text(fields(commit).message))),
        }
      } finally {
        await write('DELETE', `git/refs/heads/${branch}`).catch(() => {}) // `tidy` does it then
      }
    },
    merge: async ({number, title, sha}, {isApproved, mayChangeWorkflows, asOne, counts}) => {
      if (mayChangeWorkflows && !isApproved) throw new Error('A change to a workflow merges only with the owner’s passkey')
      const token = mayChangeWorkflows ? await tokens.forWorkflows() : undefined
      if (token === null) return 'not allowed'
      if (mayChangeWorkflows && !await counts()) return 'changed'
      const words = isApproved ? 'Approved with the owner’s passkey.' : 'Asked for in the group chat.'
      const response = await call(`pulls/${number}/merge`, {
        // `sha` makes GitHub refuse if anything was pushed since. Squashed, what was built on its commits no longer
        // fits. In our words, as in scripts/merge.mjs, because GitHub obeys some, such as [skip ci].
        method: 'PUT', body: JSON.stringify({
          sha, merge_method: asOne ? 'squash' : 'merge',
          commit_title: `Merge ${title.replaceAll('[', '(').replaceAll(']', ')').replaceAll('@', '')} (#${number})`, commit_message: words,
        }),
      }, undefined, token)
      if (response.ok) return 'merged'
      if (response.status === 409) return 'changed'
      if ([403, 405, 422].includes(response.status)) return /`?workflows`? permission/i.test(text(fields(await response.json().catch(() => null)).message)) ? 'not allowed' : 'refused'
      throw failure('merge', response.status)
    },
    contains,
    tidy: async now => {
      const old = list(await read(`git/matching-refs/heads/${PREVIEWS}`)).map(({ref}) => text(ref)).filter(ref => now - Number(/-(\d{13})-/.exec(ref)?.[1]) > MANY_MINUTES)
      for (const ref of old.slice(0, 5)) await write('DELETE', `git/${ref}`)
    },
    unfinishedDeploy: () => (unfinishedDeploy ??= (async () => {
      const {workflow_runs: runs} = fields(await read(`actions/workflows/${DEPLOY}/runs?branch=${BASE_BRANCH}&per_page=1`))
      const [latest] = list(runs)
      const failed = latest?.status === 'completed'
      return !latest || (failed && ['success', 'skipped'].includes(text(latest.conclusion))) ? null : {sha: text(latest.head_sha), url: text(latest.html_url), failed}
    })()),
    findings: async number => {
      const [owner, name] = REPOSITORY.split('/')
      const response = await request('graphql', {method: 'POST', body: JSON.stringify({query: REVIEWS, variables: {owner, name, number, author: REVIEWER.login}})})
      if (!response.ok) throw failure('graphql', response.status)
      // Also if it couldn't do it, and then it says why instead.
      const {data, errors} = fields(await response.json())
      const {reviews: found} = fields(fields(fields(data).repository).pullRequest)
      if (errors || !found) throw new Error(`GitHub didn’t say what the reviewer found in #${number}`)
      const reviews = pageOf(found)
      const pages = reviews.nodes.map(review => ({by: fields(review.author), ...pageOf(review.comments)}))
      if (reviews.hasMore || pages.some(page => page.hasMore)) return null
      return pages.flatMap(({by, nodes}) => nodes.flatMap(comment => {
        if (comment.replyTo || !Number.isSafeInteger(comment.databaseId)) return []
        const id = comment.databaseId as number
        const body = text(comment.body)
        const isTheirs = by.databaseId === REVIEWER.id
        if (!isTheirs || !KNOWN.test(body)) console.error(`The reviewer may have changed, and then its findings go unnoticed: look at how #${number} was reviewed, comment ${id}`)
        const [start, title] = (isTheirs && IMPORTANT.exec(body)) || []
        if (!start) return []
        const [line] = [comment.originalLine, comment.line].filter(Number.isSafeInteger) as number[]
        const words = `${title}\n\n${body.slice(start.length)}`.replace(/<!--[^]*?(-->|$)/g, '').replaceAll('<!--', '').replace(/\nUseful\? React with [^\n]*\s*$/, '').trim()
        return [{id, sha: text(fields(comment.originalCommit).oid), path: text(comment.path), line: line ?? null, words}]
      })).sort((a, b) => a.id - b.id)
    },
    screenshots: async branch => {
      const files = list(await find(`contents/?ref=${encodeURIComponent(`refs/heads/${branch}`)}`))
        // A submodule is listed as a file of size 0, and its `sha` is whatever somebody wrote there.
        .filter(file => file.type === 'file' && /^[\w.-]+\.png$/.test(text(file.name)) && Number(file.size) > 0 && Number(file.size) <= MAX_SCREENSHOT).slice(0, MAX_SCREENSHOTS)
      return files.map(({name, sha}) => ({name: text(name), blob: text(sha), read: async () => {
        // By that, and not by the branch, which may have changed since.
        const file = await call(`git/blobs/${text(sha)}`, {}, 'application/vnd.github.raw+json')
        if (!file.ok) throw failure('git/blobs', file.status)
        return new Uint8Array(await file.arrayBuffer())
      }}))
    },
  }
}

/** Whether GitHub sent `body`: only it and we know the secret that `signature` (X-Hub-Signature-256) was made with. */
export const isSigned = async (body: Uint8Array<ArrayBuffer>, signature: string | null, secret: string): Promise<boolean> => {
  const hex = /^sha256=([0-9a-f]{64})$/.exec(signature ?? '')?.[1]
  if (!hex) return false
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), {name: 'HMAC', hash: 'SHA-256'}, false, ['verify'])
  return crypto.subtle.verify('HMAC', key, Uint8Array.from(hex.match(/../g)!, byte => parseInt(byte, 16)), body)
}

const isAboutDeploy = (event: string | null, payload: unknown, action: string) =>
  event === 'workflow_run' && fields(fields(payload).workflow_run).path === `.github/workflows/${DEPLOY}` && fields(payload).action === action

/** Whether a webhook says that a deploy is over. */
export const isDeploy = (event: string | null, payload: unknown): boolean => isAboutDeploy(event, payload, 'completed')

/** Whether a webhook says that somebody pushed to the main branch: that starts the deploy, also when it's turned off. */
export const isPushToMain = (event: string | null, payload: unknown): boolean => isAboutDeploy(event, payload, 'requested')

/** The pull requests a webhook is about. It's only a hint to look: what's true is asked from GitHub. */
export const pullsIn = (event: string | null, payload: unknown): number[] => {
  const {pull_request: pull, workflow_run: run} = fields(payload)
  const pulls = event === 'pull_request' ? [fields(pull)] : event === 'workflow_run' ? list(fields(run).pull_requests) : []
  return pulls.map(({number}) => number).filter(Number.isSafeInteger) as number[]
}

// What Claude's part of the Worker asks of GitHub, and how it knows a webhook really comes from there.
import {fields, type Fields} from './matrix'
import {BASE_BRANCH, REPOSITORY} from './settings'

export interface Pull {
  number: number
  title: string
  body: string
  branch: string
  sha: string
  /** Into our main branch, from this repository and not a fork, and opened with the account that the
   *  sessions work with. The repository is public: strangers can open pull requests too. */
  isOurs: boolean
  draft: boolean
  state: 'open' | 'closed' | 'merged'
  mergeCommit: string
  conflicts: boolean
  createdAt: string
}
export type Checks = 'passed' | 'failed' | 'running'
export interface ChangedFile {
  path: string
  added: number
  removed: number
  isNew: boolean
}
export interface Changes {
  count: number
  /** The commit they were compared with: the newest that both sides have. */
  base: string
  /** A renamed file is in here twice: gone from its old place, and new in the other. */
  files: ChangedFile[]
  /** GitHub lists at most 300 files, so a change can touch more than `files` says. */
  complete: boolean
}
export type Merge = 'merged' | 'changed' | 'refused'

export interface GitHub {
  pull(number: number): Promise<Pull | null>
  /** The newest from a branch, open or not. */
  latestPull(branch: string): Promise<number | null>
  checks(pull: Pull): Promise<Checks>
  changes(sha: string): Promise<Changes>
  merge(number: number, sha: string): Promise<Merge>
  /** Whether `sha` has everything that `earlier` had. */
  contains(sha: string, earlier: string): Promise<boolean>
  /** Where to read why a commit of the main branch couldn't be put live, or null if that isn't so. */
  failedDeploy(sha: string): Promise<string | null>
  screenshots(branch: string): Promise<{name: string; file: Uint8Array<ArrayBuffer>}[]>
}

const TIMEOUT = 20_000
const LISTED_FILES = 300
const MAX_SCREENSHOTS = 4
const MAX_SCREENSHOT = 3_000_000
const CHECKS = 'check.yml'
const DEPLOY = 'deploy.yml'
const [OWNER] = REPOSITORY.split('/')

const list = (value: unknown): Fields[] => (Array.isArray(value) ? value.map(fields) : [])
const text = (value: unknown) => (typeof value === 'string' ? value : '')

const toPull = (pull: Fields): Pull => {
  const [head, base] = [fields(pull.head), fields(pull.base)]
  return {
    number: Number(pull.number), title: text(pull.title), body: text(pull.body),
    branch: text(head.ref), sha: text(head.sha),
    isOurs: base.ref === BASE_BRANCH && fields(head.repo).full_name === REPOSITORY && fields(pull.user).login === OWNER,
    draft: pull.draft === true,
    state: pull.merged_at ? 'merged' : pull.state === 'open' ? 'open' : 'closed',
    mergeCommit: text(pull.merge_commit_sha),
    conflicts: pull.mergeable === false,
    createdAt: text(pull.created_at),
  }
}

export const connectGitHub = (token: () => Promise<string>, api: string): GitHub => {
  const call = async (path: string, init: RequestInit = {}, accept = 'application/vnd.github+json') =>
    fetch(`${api}/repos/${REPOSITORY}/${path}`, {
      ...init, signal: AbortSignal.timeout(TIMEOUT),
      headers: {Authorization: `Bearer ${await token()}`, Accept: accept, 'User-Agent': 'achat', 'X-GitHub-Api-Version': '2022-11-28'},
    })
  const failure = (path: string, status: number) => new Error(`GitHub answered ${status} to ${path}`)
  /** Null when there's no such thing. Or when the token may not see it: GitHub doesn't tell the difference. */
  const find = async (path: string): Promise<unknown> => {
    const response = await call(path)
    if (response.status === 404) return null
    if (!response.ok) throw failure(path, response.status)
    return response.json()
  }
  const read = async (path: string): Promise<unknown> => await find(path) ?? Promise.reject(failure(path, 404))

  return {
    pull: async number => {
      const found = await find(`pulls/${number}`)
      return found === null ? null : toPull(fields(found))
    },
    latestPull: async branch => {
      const query = `state=all&base=${BASE_BRANCH}&head=${OWNER}:${encodeURIComponent(branch)}&sort=created&direction=desc&per_page=10`
      return list(await read(`pulls?${query}`)).map(toPull).find(({isOurs}) => isOurs)?.number ?? null
    },
    // The workflow's own runs, not commit statuses: anyone who can push can set those. They test the
    // commit merged into the base of that moment, which a run doesn't record: `pull_requests` says how
    // things are now. So only runs since this pull request last got a base count.
    checks: async ({number, sha, createdAt}) => {
      const [{workflow_runs: runs}, events] = await Promise.all([
        read(`actions/workflows/${CHECKS}/runs?event=pull_request&head_sha=${sha}&per_page=20`).then(fields),
        read(`issues/${number}/events?per_page=100`).then(list),
      ])
      const since = events.filter(({event}) => event === 'base_ref_changed').map(event => text(event.created_at)).reduce((a, b) => (a > b ? a : b), createdAt)
      const latest = list(runs).find(run => {
        const pulls = list(run.pull_requests)
        return text(run.created_at) >= since && fields(run.head_repository).full_name === REPOSITORY && pulls.some(pull => pull.number === number) && pulls.every(pull => fields(pull.base).ref === BASE_BRANCH)
      })
      if (latest?.status !== 'completed') return 'running'
      return latest.conclusion === 'success' ? 'passed' : 'failed'
    },
    changes: async sha => {
      const comparison = fields(await read(`compare/${BASE_BRANCH}...${sha}`))
      const files = list(comparison.files)
      return {
        count: files.length,
        base: text(fields(comparison.merge_base_commit).sha),
        files: files.flatMap(file => {
          const [added, removed, before] = [Number(file.additions), Number(file.deletions), text(file.previous_filename)]
          const change = {path: text(file.filename), added, removed, isNew: file.status === 'added' || before !== ''}
          return before ? [{path: before, added: 0, removed: 1, isNew: false}, change] : [change]
        }),
        complete: files.length < LISTED_FILES,
      }
    },
    merge: async (number, sha) => {
      // `sha` makes GitHub refuse if anything was pushed since.
      const response = await call(`pulls/${number}/merge`, {method: 'PUT', body: JSON.stringify({sha, merge_method: 'merge'})})
      if (response.ok) return 'merged'
      if (response.status === 409) return 'changed'
      if ([403, 405, 422].includes(response.status)) return 'refused'
      throw failure('merge', response.status)
    },
    contains: async (sha, earlier) => ['ahead', 'identical'].includes(text(fields(await read(`compare/${earlier}...${sha}`)).status)),
    failedDeploy: async sha => {
      const {workflow_runs: runs} = fields(await read(`actions/workflows/${DEPLOY}/runs?branch=${BASE_BRANCH}&head_sha=${sha}&per_page=1`))
      const [latest] = list(runs)
      return latest?.conclusion === 'failure' ? text(latest.html_url) : null
    },
    screenshots: async branch => {
      const names = list(await find(`contents/?ref=${encodeURIComponent(branch)}`))
        .filter(file => file.type === 'file' && /^[\w.-]+\.png$/.test(text(file.name)) && Number(file.size) <= MAX_SCREENSHOT)
        .map(file => text(file.name)).slice(0, MAX_SCREENSHOTS)
      return Promise.all(names.map(async name => {
        const file = await call(`contents/${name}?ref=${encodeURIComponent(branch)}`, {}, 'application/vnd.github.raw+json')
        if (!file.ok) throw failure('contents', file.status)
        return {name, file: new Uint8Array(await file.arrayBuffer())}
      }))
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

/** Whether a webhook says that a deploy is over. */
export const isDeploy = (event: string | null, payload: unknown): boolean =>
  event === 'workflow_run' && fields(fields(payload).workflow_run).path === `.github/workflows/${DEPLOY}` && fields(payload).action === 'completed'

/** The pull requests a webhook is about. It's only a hint to look: what's true is asked from GitHub. */
export const pullsIn = (event: string | null, payload: unknown): number[] => {
  const {pull_request: pull, workflow_run: run} = fields(payload)
  const pulls = event === 'pull_request' ? [fields(pull)] : event === 'workflow_run' ? list(fields(run).pull_requests) : []
  return pulls.map(({number}) => number).filter(Number.isSafeInteger) as number[]
}

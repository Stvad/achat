// What Claude's part of the Worker asks of GitHub, and how it knows a webhook really comes from there.
import {fields, type Fields} from './matrix'
import {BASE_BRANCH, REPOSITORY} from './settings'

export interface Pull {
  number: number
  title: string
  body: string
  branch: string
  sha: string
  /** Into our base branch and from this repository, not a fork. */
  isOurs: boolean
  draft: boolean
  state: 'open' | 'closed' | 'merged'
  conflicts: boolean
  createdAt: string
}
export type Checks = 'passed' | 'failed' | 'running'
export interface Changes {
  /** The commit they were compared with: the newest that both sides have. */
  base: string
  files: number
  /** Every file it touches, renamed ones under both names. */
  paths: string[]
  added: number
  removed: number
  /** GitHub lists at most 300 files, so a change can touch more than `paths` says. */
  complete: boolean
}
export type Merge = 'merged' | 'changed' | 'refused'

export interface GitHub {
  pull(number: number): Promise<Pull | null>
  recentPulls(): Promise<Pull[]>
  checks(pull: Pull): Promise<Checks>
  changes(sha: string): Promise<Changes>
  merge(number: number, sha: string): Promise<Merge>
  screenshots(branch: string): Promise<{name: string; file: Uint8Array<ArrayBuffer>}[]>
}

const TIMEOUT = 20_000
const LISTED_FILES = 300
const MAX_SCREENSHOTS = 4
const MAX_SCREENSHOT = 3_000_000
const CHECKS = 'check.yml'

const list = (value: unknown): Fields[] => (Array.isArray(value) ? value.map(fields) : [])
const text = (value: unknown) => (typeof value === 'string' ? value : '')

const toPull = (pull: Fields): Pull => {
  const [head, base] = [fields(pull.head), fields(pull.base)]
  return {
    number: Number(pull.number), title: text(pull.title), body: text(pull.body),
    branch: text(head.ref), sha: text(head.sha),
    isOurs: base.ref === BASE_BRANCH && fields(head.repo).full_name === REPOSITORY,
    draft: pull.draft === true,
    state: pull.merged_at ? 'merged' : pull.state === 'open' ? 'open' : 'closed',
    conflicts: pull.mergeable === false,
    createdAt: text(pull.created_at),
  }
}

export const connectGitHub = (token: string, api = 'https://api.github.com'): GitHub => {
  const call = (path: string, init: RequestInit = {}, accept = 'application/vnd.github+json') =>
    fetch(`${api}/repos/${REPOSITORY}/${path}`, {
      ...init, signal: AbortSignal.timeout(TIMEOUT),
      headers: {Authorization: `Bearer ${token}`, Accept: accept, 'User-Agent': 'achat', 'X-GitHub-Api-Version': '2022-11-28'},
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
    recentPulls: async () => list(await read(`pulls?state=all&base=${BASE_BRANCH}&sort=created&direction=desc&per_page=50`)).map(toPull),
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
        return text(run.created_at) >= since && pulls.some(pull => pull.number === number) && pulls.every(pull => fields(pull.base).ref === BASE_BRANCH)
      })
      if (latest?.status !== 'completed') return 'running'
      return latest.conclusion === 'success' ? 'passed' : 'failed'
    },
    changes: async sha => {
      const comparison = fields(await read(`compare/${BASE_BRANCH}...${sha}`))
      const files = list(comparison.files)
      const sum = (key: string) => files.reduce((total, file) => total + Number(file[key]), 0)
      return {
        base: text(fields(comparison.merge_base_commit).sha),
        files: files.length,
        paths: files.flatMap(file => [text(file.filename), text(file.previous_filename)]).filter(Boolean),
        added: sum('additions'), removed: sum('deletions'), complete: files.length < LISTED_FILES,
      }
    },
    merge: async (number, sha) => {
      // `sha` makes GitHub refuse if anything was pushed since.
      const response = await call(`pulls/${number}/merge`, {method: 'PUT', body: JSON.stringify({sha, merge_method: 'merge'})})
      if (response.ok) return 'merged'
      if (response.status === 409) return 'changed'
      if (response.status === 405 || response.status === 422) return 'refused'
      throw failure('merge', response.status)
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

/** The pull requests a webhook is about. It's only a hint to look: what's true is asked from GitHub. */
export const pullsIn = (event: string | null, payload: unknown): number[] => {
  const {pull_request: pull, workflow_run: run} = fields(payload)
  const pulls = event === 'pull_request' ? [fields(pull)] : event === 'workflow_run' ? list(fields(run).pull_requests) : []
  return pulls.map(({number}) => number).filter(Number.isSafeInteger) as number[]
}

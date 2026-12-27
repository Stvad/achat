// What Claude's part of the Worker asks of GitHub, and how it knows a webhook really comes from there.
import {sha256} from './hash'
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
export type Merge = 'merged' | 'changed' | 'refused'

export interface GitHub {
  pull(number: number): Promise<Pull | null>
  /** Those that something happened with lately, open or not, the latest first. Whether they have conflicts isn't in there. */
  recentPulls(): Promise<Pull[]>
  checks(pull: Pull): Promise<Checks>
  /** The commit that the main branch is at. */
  mainCommit(): Promise<string>
  /** What merging would change on the main branch as it is now. */
  changes(pull: Pull): Promise<Changes | 'conflict'>
  merge(pull: Pull, words: string): Promise<Merge>
  /** Whether `sha` has everything that `earlier` had. */
  contains(sha: string, earlier: string): Promise<boolean>
  /** Removes what's left of `changes` that were cut off. */
  tidy(now: number): Promise<void>
  /** The latest deploy, unless it's over and worked, or did nothing. */
  unfinishedDeploy(): Promise<{sha: string; url: string; failed: boolean} | null>
  /** The oldest first. Null if there are more comments than we read: somebody else's could hide some. */
  findings(number: number): Promise<Finding[] | null>
  screenshots(branch: string): Promise<{name: string; file: Uint8Array<ArrayBuffer>}[]>
}

const TIMEOUT = 20_000
const LISTED_FILES = 300
const MAX_SCREENSHOTS = 4
const MAX_SCREENSHOT = 3_000_000
const CHECKS = 'check.yml'
const DEPLOY = 'deploy.yml'
const [OWNER] = REPOSITORY.split('/')
/** The account of the automatic reviewer at GitHub (https://api.github.com/users/chatgpt-codex-connector%5Bbot%5D). Names can be taken by others. */
const REVIEWER = 199175422
/** How it begins what it takes for important. What follows on that line is the title. */
const IMPORTANT = /^\*\*<sub><sub>!\[P[01] Badge\]\([^)\s]*\)<\/sub><\/sub>[ \t]*(\S.*?)\*\*\s*/
/** Of all comments, as text. Reading more would take longer than we're given. */
const MAX_COMMENTS = 1_000_000
const PREVIEWS = 'claude-preview/'
const MANY_MINUTES = 15 * 60 * 1000

const list = (value: unknown): Fields[] => (Array.isArray(value) ? value.map(fields) : [])
const text = (value: unknown) => (typeof value === 'string' ? value : '')

/** Whether `page` has every line of `merged`. It may have more: what's in the main branch by now. */
const hasAll = (page: Fields[], merged: Fields[]): boolean => merged.every(file => {
  const shown = page.find(({filename}) => filename === file.filename)
  const [lines, left] = [linesOf(file), shown && linesOf(shown)]
  if (!shown || shown.status !== file.status || shown.previous_filename !== file.previous_filename) return false
  // Without lines, as for a picture, only what it becomes can be compared, and that's all there is to it if it wasn't there, or is gone.
  if (!lines || !left) return !lines && !left && shown.sha === file.sha && ['added', 'removed'].includes(text(file.status))
  return lines.every(line => {
    const at = left.indexOf(line)
    return at >= 0 && left.splice(at, 1)
  })
})

const linesOf = ({patch}: Fields) => (typeof patch === 'string' ? patch.split('\n').filter(line => /^[+-]/.test(line)) : null)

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

  const mainCommit = async () => text(fields(await read(`commits/${BASE_BRANCH}`)).sha)
  const contains = async (sha: string, earlier: string) => ['ahead', 'identical'].includes(text(fields(await find(`compare/${earlier}...${sha}`)).status))
  const write = async (method: string, path: string, body?: object, also: number[] = []): Promise<Response> => {
    const response = await call(path, {method, body: body && JSON.stringify(body)})
    if (!response.ok && !also.includes(response.status)) throw failure(path, response.status)
    return response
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
        read(`issues/${number}/events?per_page=100`).then(list),
      ])
      const since = events.filter(({event}) => event === 'base_ref_changed' || event === 'automatic_base_change_succeeded').map(event => text(event.created_at)).reduce((a, b) => (a > b ? a : b), createdAt)
      // They come oldest first, so with a full page the latest change of base may be missing.
      if (events.length >= 100) return {state: 'running', url: ''}
      const latest = list(runs).find(run => {
        const pulls = list(run.pull_requests)
        // Skipped is what it is for a draft. Once that's ready, another one comes, if there wasn't one before.
        return run.conclusion !== 'skipped' && text(run.created_at) >= since && fields(run.head_repository).full_name === REPOSITORY && pulls.some(pull => pull.number === number) && pulls.every(pull => fields(pull.base).ref === BASE_BRANCH)
      })
      const isOver = latest?.status === 'completed'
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
        const merged = await write('POST', 'merges', {base: branch, head: sha, commit_message: `See what #${number} would change`}, [204, 409])
        if (merged.status === 409) return 'conflict'
        const isInMain = merged.status === 204 && await contains(main, sha)
        const {sha: preview, parents} = isInMain ? {sha: main, parents: [{sha: main}, {sha}]} : fields(await merged.json().catch(() => null))
        // Any session can push to that branch.
        if (list(parents).map(parent => parent.sha).join() !== [main, sha].join()) throw new Error('Something else got into the preview of a merge')
        const [compared, page] = (await Promise.all([text(preview), sha].map(head => read(`compare/${main}...${head}`)))).map(fields)
        const files = list(compared.files)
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
        }
      } finally {
        await write('DELETE', `git/refs/heads/${branch}`).catch(() => {}) // `tidy` does it then
      }
    },
    merge: async ({number, title, sha}, words) => {
      const response = await call(`pulls/${number}/merge`, {
        // `sha` makes GitHub refuse if anything was pushed since. As one commit, so that no session's own
        // commits become part of the main branch: they could mislead a later comparison. And in our
        // words, because GitHub obeys some in there, such as [skip ci].
        method: 'PUT', body: JSON.stringify({sha, merge_method: 'squash', commit_title: `${title.replaceAll('[', '(')} (#${number})`, commit_message: words}),
      })
      if (response.ok) return 'merged'
      if (response.status === 409) return 'changed'
      if ([403, 405, 422].includes(response.status)) return 'refused'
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
      const path = `pulls/${number}/comments?sort=created&direction=asc&per_page=100`
      const response = await call(path)
      if (!response.ok) throw failure(path, response.status)
      const answer = await response.text()
      const comments = answer.length > MAX_COMMENTS ? null : list(JSON.parse(answer))
      if (!comments || comments.length >= 100) return null
      return comments.flatMap(comment => {
        const {id, type} = fields(comment.user)
        if (id !== REVIEWER || type !== 'Bot' || comment.in_reply_to_id || !Number.isSafeInteger(comment.id)) return []
        const body = text(comment.body)
        const [start, title] = IMPORTANT.exec(body) ?? []
        if (!start) return []
        const [line] = [comment.original_line, comment.line].filter(Number.isSafeInteger) as number[]
        const words = `${title}\n\n${body.slice(start.length)}`.replace(/<!--[^]*?(-->|$)/g, '').replaceAll('<!--', '').replace(/\nUseful\? React with [^\n]*\s*$/, '').trim()
        // By the commit it looked at: `commit_id` moves along with what's pushed.
        return [{id: comment.id as number, sha: text(comment.original_commit_id), path: text(comment.path), line: line ?? null, words}]
      })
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

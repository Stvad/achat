// From a pull request to a message somebody can approve, and from the approval to the merge.
// Every step looks up what's true on GitHub and says what hasn't been said yet, so a webhook that
// comes twice does no harm, and one that never comes is made up for by the hourly check.
import {QUESTION} from './deployer'
import {inThread, say, tellAsker, threadOf, type Desk} from './desk'
import type {Changes, Checks, Pull} from './github'
import {fields, type MatrixEvent} from './matrix'
import type {Run} from './runs'
import {mayApprove, REPOSITORY} from './settings'

const HOUR = 60 * 60 * 1000
const PATIENCE = 3 * HOUR
const MAX_SECTION = 1200

/** `look`: the checks passed, but that says too little for a ✅ in the chat to be enough. */
type Outcome = 'passed' | 'look' | 'failed' | 'conflict'
/** Goes along in a result, so that a ✅ on it covers one commit and nothing pushed later. The base is
 *  part of that: whoever can push can move the main branch, and the same commit then changes something
 *  else than the message says. */
interface Result {
  run: string
  pull: number
  sha: string
  base: string
  outcome: Outcome
}
export const RESULT = 'dev.achat.result'

const branchOf = (run: Run) => `claude/ask-${run.id}`
const requestOf = ({branch}: Pull) => /^claude\/ask-([0-9a-f]{12})$/.exec(branch)?.[1]

// The first that matches a file names it. The words finish "Look closely: it changes …".
const AREAS: [RegExp, string][] = [
  [/^\.github\//, 'how the checks run'],
  [/^(src\/)?engine\//, 'the engine, which holds keys and messages'],
  [/^worker\//, 'the server part, which also decides who may approve'],
  [/^deploy\//, 'the copy of the job that puts changes live'],
  [/^(public\/_headers|wrangler\.jsonc)$/, 'the security settings'],
  [/^(package\.json|pnpm-.*\.yaml|\.npmrc|\.pnpmfile.*)$/, 'which code by others achat runs'],
  [/^src\/app\/(SignIn|Recovery)/, 'signing in or recovery'],
  [/^src\/app\/TrustNote/, 'the trust warnings'],
  [/^public\/.*\.js$/, 'the service worker, which can change every page'],
  [/^(AGENTS|CLAUDE)\.md$|^\.claude\//, 'the instructions Claude works by'],
  [/^(scripts|eslint-rules)\/|^tsconfig[^/]*$|^[^/]*\.config\.[a-z]+$|\.test\.tsx?$|\.testing\.ts$/, 'the tests or the tools that run them'],
]
const areasOf = (paths: string[]): string[] => {
  const touched = new Set(paths.map(path => AREAS.find(([pattern]) => pattern.test(path))))
  return AREAS.filter(area => touched.has(area)).map(([, words]) => words)
}

// Not scripts/browser/, where new features add their tests.
const DECIDES_CHECKS = /^(\.github\/|scripts\/[^/]+$|eslint-rules\/|package\.json$|pnpm-[^/]*\.yaml$|\.npmrc$|\.pnpmfile|tsconfig[^/]*$|[^/]*\.config\.[a-z]+$)/
/** A change to the checks can make them pass, so "checks passed" says nothing about it. */
const canMergeFromChat = ({paths, complete}: Changes) => complete && !paths.some(path => DECIDES_CHECKS.test(path))

const linkTo = (number: number) => `https://github.com/${REPOSITORY}/pull/${number}`

/** The text under a heading of the description, without pictures and hidden comments. */
const sectionOf = (body: string, heading: string): string => {
  const [, ...sections] = body.replaceAll('\r', '').replace(/<!--[^]*?(-->|$)/g, '').split(/^## +/m)
  const section = sections.find(text => text.split('\n', 1)[0].trim().toLowerCase() === heading.toLowerCase())
  const text = section?.slice(section.indexOf('\n') + 1).replace(/!\[[^\]]*\]\([^)]*\)/g, '').trim() ?? ''
  return text.length > MAX_SECTION ? `${text.slice(0, MAX_SECTION)} …` : text
}

/** Marks every line as somebody else's words. The session wrote them, and may have been talked into anything. */
const quote = (text: string): string => text
  .replace(/[\u2028\u2029]/g, '\n').replace(/[^\P{Cc}\n]|[\u200e\u200f\u202a-\u202e\u2066-\u2069]/gu, '')
  .replace(/\n\s*\n/g, '\n\n').trim().replace(/^/gm, '│ ')

/** Our own findings come first, and only then what the pull request says about itself. */
const describe = (pull: Pull, run: Run, changes: Changes, outcome: Outcome): string => {
  const session = run.session_url ? `the session (${run.session_url})` : 'the session'
  const areas = areasOf(changes.paths)
  const size = changes.complete ? `${changes.files} ${changes.files === 1 ? 'file' : 'files'}, +${changes.added} −${changes.removed} lines.` : '300 files or more.'
  return [
    outcome === 'failed' ? `This can’t go in: its checks failed. Open ${session} and ask for a fix.`
      : outcome === 'conflict' ? `This can’t go in: it doesn’t fit with other changes made since. Open ${session} and ask to bring it up to date.`
      : outcome === 'passed' ? 'Ready, and the checks passed. It waits for an admin, as every change does for now: put a ✅ on this message to merge it.'
      : 'The checks passed, but a ✅ here can’t merge it: it changes the checks themselves, or too many files to list. An admin has to look at it on GitHub.',
    `${size}${areas.length ? ` Look closely: it changes ${areas.join('; ')}.` : ''}\n${linkTo(pull.number)}`,
    `What the pull request says:\n${quote([
      pull.title,
      sectionOf(pull.body, 'What changed') || '(nothing about what changed)',
      `Not tested: ${sectionOf(pull.body, 'Not tested') || '(it doesn’t say)'}`,
    ].join('\n\n'))}`,
  ].join('\n\n')
}

/** Width and height from the start of a PNG, or null if it isn't one. */
const pngSize = (file: Uint8Array<ArrayBuffer>) => {
  const view = new DataView(file.buffer)
  return file.length > 24 && view.getUint32(0) === 0x89504e47 ? {w: view.getUint32(16), h: view.getUint32(20)} : null
}

const showScreenshots = async ({github, matrix}: Desk, run: Run, sha: string): Promise<void> => {
  for (const {name, file} of await github.screenshots(`${branchOf(run)}-screenshots`)) {
    const size = pngSize(file)
    if (!size) continue
    await matrix.send(`claude-${run.id}-${sha}-${name}`, {
      msgtype: 'm.image', body: name, url: await matrix.upload(file, 'image/png'),
      info: {mimetype: 'image/png', size: file.length, ...size}, 'm.mentions': {}, ...inThread(run.thread_id),
    })
  }
}

const outcomeOf = ({conflicts, draft}: Pull, checks: Checks): Exclude<Outcome, 'look'> | null =>
  conflicts ? 'conflict' : draft || checks === 'running' ? null : checks

const finish = async (desk: Desk, run: Run, state: 'merged' | 'closed'): Promise<void> => {
  if (run.state === state) return
  await tellAsker(desk, run, `${run.pull_number}-${state}`, state === 'merged'
    ? desk.deployer ? 'Merged.' : 'Merged. It isn’t live yet: the owner has to deploy it by hand.'
    : 'The pull request was closed without merging, so this won’t go in.')
  await desk.runs.update(run, {state})
}

/** The request a pull request came from. If a session opens another one, that takes over. */
const findRun = async ({runs}: Desk, pull: Pull): Promise<Run | null> => {
  const known = await runs.byPull(pull.number)
  if (known) return known
  const id = pull.isOurs && requestOf(pull)
  const run = id ? await runs.byId(id) : null
  if (!run || (run.pull_number ?? 0) > pull.number) return null
  return runs.update(run, {pull_number: pull.number, state: 'working', announced_at: null, overdue_at: null, reported: null})
}

const announce = async (desk: Desk, run: Run, {number, draft}: Pull): Promise<void> => {
  const waitingFor = draft ? 'It’s still a draft. I’ll say more when it’s marked as ready.' : 'I’ll say what changed when its checks are done.'
  if (run.announced_at === null) {
    await tellAsker(desk, run, `${number}-announcement`, `There’s a pull request: ${linkTo(number)}\n${waitingFor}`)
    await desk.runs.update(run, {announced_at: desk.now})
  } else if (run.overdue_at === null && desk.now - run.announced_at >= PATIENCE) {
    await tellAsker(desk, run, `${number}-overdue`, `After three hours, ${draft ? 'the pull request is still a draft' : 'the checks still have no result'}, so something may be stuck: ${linkTo(number)}`)
    await desk.runs.update(run, {overdue_at: desk.now})
  }
}

/** Says what's new about a pull request, if it came from a request. Safe to repeat. */
export const lookAt = async (desk: Desk, number: number): Promise<void> => {
  const {github, runs, settings} = desk
  const pull = await github.pull(number)
  if (!pull) return
  let run = await findRun(desk, pull)
  if (!run || run.state === 'merged') return
  if (pull.state !== 'open') return finish(desk, run, pull.state)
  if (run.state !== 'working') run = await runs.update(run, {state: 'working'}) // reopened, or it started after all

  const {sha} = pull
  const state = outcomeOf(pull, await github.checks(pull))
  if (!state) return announce(desk, run, pull)
  const changes = await github.changes(sha)
  const outcome = state === 'passed' && !canMergeFromChat(changes) ? 'look' : state
  const reported = `${sha}-${changes.base}-${outcome}`
  if (run.reported === reported) return
  await showScreenshots(desk, run, sha).catch(error => console.error('Couldn’t show the screenshots', error))
  const admins = [...settings.people].filter(([, role]) => mayApprove(role)).map(([id]) => id)
  const result: Result = {run: run.id, pull: number, sha, base: changes.base, outcome}
  await tellAsker(desk, run, `${number}-${reported}`, describe(pull, run, changes, outcome), outcome === 'passed' ? admins : [], {[RESULT]: result})
  await runs.update(run, {reported})
}

/** Someone put a ✅ on `target`. It counts only on a result that asked for one, and for that commit. */
export const approve = async (desk: Desk, reaction: MatrixEvent, target: string): Promise<void> => {
  const {settings, github, matrix, runs, deployer} = desk
  const message = await matrix.event(target)
  if (message?.sender !== settings.claude) return
  const isAdmin = mayApprove(settings.people.get(reaction.sender))
  const thread = threadOf(message)
  const reply = async (text: string): Promise<void> => void await say(desk, thread, `approval-${reaction.id}`, text, [reaction.sender])
  const putLive = async (): Promise<void> => {
    if (!deployer || !await runs.claimDeploy(reaction.id, desk.now)) return
    let started = false
    try {
      started = await deployer.start(reaction.id)
    } finally {
      if (!started) await runs.releaseDeploy(reaction.id)
    }
    await reply(started
      ? 'It’s being tested once more and then put live, which takes some minutes. I’ll say here when it’s done.'
      : 'I couldn’t start putting it live. My token for that may have run out.')
  }
  if (QUESTION in message.content) return isAdmin ? putLive() : undefined

  const result = fields(message.content[RESULT]) as Partial<Result>
  const run = result.run && result.outcome === 'passed' ? await runs.byId(result.run) : null
  if (!run || !result.sha) return
  if (!isAdmin) return reply('Thanks! Only an admin’s ✅ merges it, though.')
  if (run.pull_number !== result.pull) return reply('There’s a newer pull request for this, so I didn’t merge that one.')

  const pull = await github.pull(result.pull!)
  if (!pull) throw new Error('GitHub no longer shows the pull request')
  if (pull.state !== 'open') {
    await lookAt(desk, pull.number)
    // Merged by hand, or we were cut off after merging, or putting it live failed and this is another try.
    return pull.state === 'merged' ? putLive() : undefined
  }
  const changed = 'It has changed since that message, so I didn’t merge it. I’ll post the new result when its checks are done. Please look at that one.'
  if (pull.sha !== result.sha) return reply(changed)
  if (!pull.isOurs) return reply('The pull request no longer goes where it should, so I didn’t merge it. Please look at it on GitHub.')
  if (outcomeOf(pull, await github.checks(pull)) !== 'passed') return reply('I can’t merge it: its checks haven’t passed, or it doesn’t fit with other changes made since.')
  if ((await github.changes(pull.sha)).base !== result.base) {
    await reply('The main branch has changed in a way that makes this change something else than that message says, so I didn’t merge it. Please look at the new result.')
    return lookAt(desk, pull.number)
  }

  const merge = await github.merge(pull.number, pull.sha)
  if (merge === 'merged') {
    await finish(desk, run, 'merged')
    return putLive()
  }
  return reply(merge === 'changed' ? changed : 'GitHub refused to merge it. The pull request says why.')
}

/** The hourly check: makes up for webhooks that never came, and says when a session came to nothing.
 *  `recent` is null when GitHub couldn't be asked. */
export const catchUp = async (desk: Desk, run: Run, recent: Pull[] | null): Promise<void> => {
  const number = recent?.find(pull => pull.isOurs && requestOf(pull) === run.id)?.number ?? run.pull_number
  if (number) return lookAt(desk, number)
  if (run.state !== 'working' || run.overdue_at !== null || desk.now - run.created_at < PATIENCE) return
  await tellAsker(desk, run, 'overdue', (recent
    ? 'No pull request has come out of this after three hours. '
    : 'I can’t read GitHub, so I don’t know whether a pull request came out of this. My token may have run out. ')
    + (run.session_url ? `The session may have a question, or an answer: ${run.session_url}` : 'It probably never started. Please ask again.'))
  await desk.runs.update(run, {overdue_at: desk.now})
}

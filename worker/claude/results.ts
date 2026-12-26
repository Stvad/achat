// From a pull request to a message somebody can approve, and from the approval to the merge.
// Every step looks up what's true on GitHub and says what hasn't been said yet, so a webhook that
// comes twice does no harm, and one that never comes is made up for by the hourly check.
import {inThread, say, tellAsker, type Desk} from './desk'
import type {Changes, Checks, Pull} from './github'
import type {MatrixEvent} from './matrix'
import type {Outcome, Run} from './runs'
import {mayApprove} from './settings'

const HOUR = 60 * 60 * 1000
const MAX_SECTION = 1200

const branchOf = (run: Run) => `claude/ask-${run.id}`
const requestOf = ({branch}: Pull) => /^claude\/ask-([0-9a-f]{12})$/.exec(branch)?.[1]

// The first that matches a file names it. The words finish "Look closely: it changes …".
const AREAS: [RegExp, string][] = [
  [/^\.github\//, 'how the checks run'],
  [/^(src\/)?engine\//, 'the engine, which holds keys and messages'],
  [/^worker\//, 'the server part, which also decides who may approve'],
  [/^(public\/_headers|wrangler\.jsonc)$/, 'the security settings'],
  [/^(package\.json|pnpm-.*\.yaml|\.npmrc|\.pnpmfile.*)$/, 'which code by others achat runs'],
  [/^src\/app\/(SignIn|Recovery)/, 'signing in or recovery'],
  [/^src\/app\/TrustNote/, 'the trust warnings'],
  [/^public\/.*\.js$/, 'the service worker, which can change every page'],
  [/^(AGENTS|CLAUDE)\.md$|^\.claude\//, 'the instructions Claude works by'],
  [/^(scripts|eslint-rules)\/|^tsconfig[^/]*$|^[^/]*\.config\.[a-z]+$|\.test\.tsx?$|\.testing\.ts$/, 'the tests or the tools that run them'],
]
export const areasOf = (paths: string[]): string[] => {
  const touched = new Set(paths.map(path => AREAS.find(([pattern]) => pattern.test(path))))
  return AREAS.filter(area => touched.has(area)).map(([, words]) => words)
}

// Not scripts/browser/, where new features add their tests.
const DECIDES_CHECKS = /^(\.github\/|scripts\/[^/]+$|eslint-rules\/|package\.json$|pnpm-workspace\.yaml$|\.npmrc$|\.pnpmfile|tsconfig[^/]*$|[^/]*\.config\.[a-z]+$)/
/** A change to the checks can make them pass, so "checks passed" says nothing about it. */
const canMergeFromChat = ({paths, complete}: Changes) => complete && !paths.some(path => DECIDES_CHECKS.test(path))

/** The text under a heading of the description, which the session wrote. Without pictures and hidden comments. */
export const sectionOf = (body: string, heading: string): string => {
  const [, ...sections] = body.replaceAll('\r', '').replace(/<!--[\s\S]*?(-->|$)/g, '').split(/^## +/m)
  const section = sections.find(text => text.split('\n', 1)[0].trim().toLowerCase() === heading.toLowerCase())
  const text = section?.slice(section.indexOf('\n') + 1).replace(/!\[[^\]]*\]\([^)]*\)/g, '').trim() ?? ''
  return text.length > MAX_SECTION ? `${text.slice(0, MAX_SECTION)} …` : text
}

const result = (pull: Pull, run: Run, changes: Changes, outcome: Outcome): string => {
  const session = run.session_url ? `the session (${run.session_url})` : 'the session'
  const areas = areasOf(changes.paths)
  const size = changes.complete ? `${changes.files} ${changes.files === 1 ? 'file' : 'files'}, +${changes.added} −${changes.removed} lines.` : 'More than 300 files.'
  return [
    pull.title,
    sectionOf(pull.body, 'What changed') || 'The pull request doesn’t say in plain words what changed.',
    `Not tested: ${sectionOf(pull.body, 'Not tested') || 'it doesn’t say.'}`,
    `${pull.url}\n${size}${areas.length ? ` Look closely: it changes ${areas.join('; ')}.` : ''}`,
    outcome === 'failed' ? `The checks failed, so it can’t go in. Open ${session} and ask for a fix.`
      : outcome === 'conflict' ? `It doesn’t fit with other changes made since, so it can’t go in. Open ${session} and ask to bring it up to date.`
      : canMergeFromChat(changes) ? 'The checks passed. It waits for an admin, as every change does for now: put a ✅ on this message to merge it.'
      : 'The checks passed, but a ✅ here can’t merge it: it changes the checks themselves, or too many files to list. An admin has to look at it on GitHub.',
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

const outcomeOf = ({conflicts, draft}: Pull, checks: Checks): Outcome | null =>
  conflicts ? 'conflict' : draft || checks === 'running' ? null : checks

const finish = async (desk: Desk, run: Run, state: 'merged' | 'closed'): Promise<void> => {
  if (run.state === state) return
  await tellAsker(desk, run, state, state === 'merged'
    ? 'Merged. It isn’t live yet: that takes a deploy, which the owner does by hand for now.'
    : 'The pull request was closed without merging, so this won’t go in.')
  await desk.runs.update(run, {state})
}

const findRun = async ({runs}: Desk, pull: Pull): Promise<Run | null> => {
  const known = await runs.byPull(pull.number)
  if (known) return known
  const id = pull.isOurs && requestOf(pull)
  const run = id ? await runs.byId(id) : null
  return run && run.pull_number === null ? runs.update(run, {pull_number: pull.number}) : null
}

/** Says what's new about a pull request, if it came from a request. Safe to repeat. */
export const lookAt = async (desk: Desk, number: number): Promise<void> => {
  const {github, runs, settings, now} = desk
  const pull = await github.pull(number)
  const run = pull && await findRun(desk, pull)
  if (!run || run.state === 'merged') return
  if (pull.state !== 'open') return finish(desk, run, pull.state)
  if (run.state !== 'working') await runs.update(run, {state: 'working'}) // reopened, or it started after all

  const outcome = outcomeOf(pull, await github.checks(pull))
  if (!outcome) {
    if (run.announced_at !== null) return
    await tellAsker(desk, run, 'announcement', `There’s a pull request: ${pull.url}\nThe checks are running. I’ll say what changed when they’re done.`)
    return void await runs.update(run, {announced_at: now})
  }
  if (await runs.hasReport(run, pull.sha, outcome)) return
  const changes = await github.changes(pull.sha)
  await showScreenshots(desk, run, pull.sha).catch(error => console.error('Couldn’t show the screenshots', error))
  const admins = [...settings.people].filter(([, role]) => mayApprove(role)).map(([id]) => id)
  const eventId = await tellAsker(desk, run, `${pull.sha}-${outcome}`, result(pull, run, changes, outcome), outcome === 'passed' ? admins : [])
  await runs.addReport({event_id: eventId, run_id: run.id, sha: pull.sha, outcome})
}

/** Someone put a ✅ on `target`. It covers the one commit which that message described. */
export const approve = async (desk: Desk, reaction: MatrixEvent, target: string): Promise<void> => {
  const {settings, github, runs} = desk
  const report = await runs.report(target)
  const run = report && await runs.byId(report.run_id)
  if (!run || run.state === 'merged' || run.pull_number === null) return
  const reply = (text: string) => say(desk, run.thread_id, `approval-${reaction.id}`, text, [reaction.sender])
  if (!mayApprove(settings.people.get(reaction.sender))) return void await reply('Thanks! Only an admin’s ✅ merges it, though.')

  const pull = await github.pull(run.pull_number)
  if (!pull || pull.state !== 'open') return lookAt(desk, run.pull_number)
  const changed = 'It has changed since that message, so I didn’t merge it. I’ll post the new result when its checks are done. Please look at that one.'
  if (pull.sha !== report.sha) return void await reply(changed)
  if (!pull.isOurs) return void await reply('The pull request no longer goes where it should, so I didn’t merge it. Please look at it on GitHub.')
  if (outcomeOf(pull, await github.checks(pull)) !== 'passed') return void await reply('I can’t merge it: its checks haven’t passed, or it doesn’t fit with other changes made since.')
  if (!canMergeFromChat(await github.changes(report.sha))) return void await reply('I can’t merge this one from here. Please look at it on GitHub.')

  const merge = await github.merge(pull, report.sha)
  if (merge === 'merged') return finish(desk, run, 'merged')
  await reply(merge === 'changed' ? changed : 'GitHub refused to merge it. The pull request says why.')
}

/** The hourly check: makes up for webhooks that never came, and says when a session came to nothing. */
export const catchUp = async (desk: Desk, run: Run, recent: Pull[]): Promise<void> => {
  const number = run.pull_number ?? recent.find(pull => requestOf(pull) === run.id)?.number
  if (number) return lookAt(desk, number)
  if (run.state !== 'working' || run.overdue_at !== null || desk.now - run.created_at < 3 * HOUR) return
  await tellAsker(desk, run, 'overdue', 'No pull request has come out of this after three hours. '
    + (run.session_url ? `The session may have a question, or an answer: ${run.session_url}` : 'It probably never started. Please ask again.'))
  await desk.runs.update(run, {overdue_at: desk.now})
}

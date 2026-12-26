// From a pull request to a message somebody can approve, and from the approval to the merge.
// Every step looks up what's true on GitHub and says what hasn't been said yet, so a webhook that
// comes twice does no harm, and one that never comes is made up for by the hourly check.
import {everyone, inThread, quote, say, tellAsker, threadOf, type Desk} from './desk'
import type {Changes, Checks, Pull} from './github'
import {fields, type Fields, type MatrixEvent} from './matrix'
import type {Proposal} from './proposals'
import type {Run} from './runs'
import {mayApprove, REPOSITORY} from './settings'
import {isListening} from './talk'
import {canMergeFromChat, sensitiveParts} from './touched'

const HOUR = 60 * 60 * 1000
const PATIENCE = 3 * HOUR
const MAX_SECTION = 1200

/** `look`: the checks passed, but that says too little for a ✅ in the chat to be enough. */
type Outcome = 'passed' | 'look' | 'failed' | 'conflict'
/** Goes along in a result, so that a ✅ on it covers one commit, and only as long as merging it does
 *  what the message says. */
interface Result {
  run: string
  pull: number
  sha: string
  changes: string
  outcome: Outcome
}
export const RESULT = 'dev.achat.result'

/** A pull request that we follow, and what we know of the request it came from. */
interface Case {
  proposal: Proposal
  run: Run
}
const tell = (desk: Desk, {run}: Case, occasion: string, body: string, alsoNotify?: string[], more?: Fields): Promise<string> =>
  tellAsker(desk, run, occasion, body, alsoNotify, more)

const branchOf = (run: Run) => `claude/ask-${run.id}`
const requestOf = ({branch}: Pull) => /^claude\/ask-([0-9a-f]{12})$/.exec(branch)?.[1]

/** Why a change that passed its checks waits for a ✅. If there's nothing here, it merges by itself. */
const reasonsToWait = async ({settings, runs, now}: Desk, {proposal, run: {id}}: Case, pull: Pull, changes: Changes): Promise<string[]> => {
  const parts = sensitiveParts(changes)
  const run = (await runs.byId(id))! // as it is now: something may have been written meanwhile
  return [
    ...(settings.people.get(run.asker) !== 'owner' ? ['somebody else than the owner asked for it'] : !settings.ownerSkipsApproval ? ['for now every change does']
      : run.stop_at === null && await runs.hasNews(run, Date.parse(pull.createdAt)) ? ['something was written in this thread since, or hasn’t reached its session, so it may not be in here'] : []),
    ...(run.stop_at === null ? [] : ['its session was told to stop']),
    ...(proposal.look_because ? [proposal.look_because] : []),
    ...(run.look_because ? [run.look_because] : await runs.othersWordsAbout(run, now) ? ['another request with somebody else’s words is about, and its session can reach this one’s branch'] : []),
    ...(parts.length ? [`it changes ${parts.join('; ')}`] : []),
  ]
}

const sum = ({files}: Changes, key: 'added' | 'removed') => files.reduce((total, file) => total + file[key], 0)
const linkTo = (number: number) => `https://github.com/${REPOSITORY}/pull/${number}`

/** The text under a heading of the description, without pictures and hidden comments. */
const sectionOf = (body: string, heading: string): string => {
  const [, ...sections] = body.replaceAll('\r', '').replace(/<!--[^]*?(-->|$)/g, '').split(/^## +/m)
  const section = sections.find(text => text.split('\n', 1)[0].trim().toLowerCase() === heading.toLowerCase())
  const text = section?.slice(section.indexOf('\n') + 1).replace(/!\[[^\]]*\]\([^)]*\)/g, '').trim() ?? ''
  return text.length > MAX_SECTION ? `${text.slice(0, MAX_SECTION)} …` : text
}

/** Our own findings come first, and only then what the pull request says about itself. */
const describe = (pull: Pull, run: Run, changes: Changes | null, outcome: Outcome, reasons: string[]): string => {
  const session = run.session_url ? `the session (${run.session_url})` : 'the session'
  const size = !changes ? '' : changes.complete ? `${changes.count} ${changes.count === 1 ? 'file' : 'files'}, +${sum(changes, 'added')} −${sum(changes, 'removed')} lines.\n` : '300 files or more.\n'
  return [
    outcome === 'failed' ? `This can’t go in: its checks failed. Open ${session} and ask for a fix.`
      : outcome === 'conflict' ? `This can’t go in: it doesn’t fit with other changes made since. Open ${session} and ask to bring it up to date.`
      : outcome === 'look' ? 'The checks passed, but a ✅ here can’t merge it: it changes the checks themselves, files I have no rule for, or too many to list. Somebody has to read it and merge it from the owner’s computer.'
      : reasons.length ? `Ready, and the checks passed. It waits for an admin to put a ✅ on this message, because ${reasons.join(', and because ')}.`
      : 'The checks passed. It merges by itself, because the owner asked for it and it changes nothing that needs a second look.',
    `${size}${linkTo(pull.number)}`,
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

const finish = async (desk: Desk, found: Case, pull: Pull): Promise<void> => {
  const state = pull.state === 'merged' && pull.isOurs ? 'merged' : 'closed' // not if it was merged into some other branch
  if (found.proposal.state === state) return
  await tell(desk, found, `${pull.number}-${state}`, state === 'merged'
    ? 'Merged. Next, all checks run once more and it goes live, which takes about a quarter of an hour. I’ll say so here.'
    : 'The pull request was closed without merging, so this won’t go in.')
  await desk.proposals.update(found.proposal, state === 'merged' ? {state, merged_sha: pull.mergeCommit, merged_at: desk.now} : {state})
  await desk.runs.update(found.run, {state})
}

/** Merges it, or returns what kept it from that. `found` and `pull` are as they were just looked up. */
const merge = async (desk: Desk, found: Case, pull: Pull): Promise<'changed' | 'refused' | null> => {
  const outcome = await desk.github.merge(pull)
  // Asked again, because GitHub also refuses what somebody else, or we a moment ago, have merged.
  const after = await desk.github.pull(pull.number)
  if (after?.state === 'merged') await finish(desk, found, after)
  else if (outcome !== 'merged') return outcome
  return null
}

/** What we know of a pull request. If a session opens another one, that takes over, but nobody has asked
 *  for a second change, so it doesn't merge by itself. Null if it isn't, or no longer, ours to follow. */
const find = async ({runs, proposals, now}: Desk, pull: Pull): Promise<Case | null> => {
  const known = await proposals.byNumber(pull.number)
  const id = known ? known.run_id : pull.isOurs && requestOf(pull)
  const run = id ? await runs.byId(id) : null
  if (!run || (run.pull_number ?? 0) > pull.number) return null
  if (known) return {proposal: known, run}
  const because = run.state === 'failed' ? 'it was given up before'
    : run.pull_number !== null && run.pull_number !== pull.number ? 'it’s another pull request for a request that had one' : null
  const proposal = await proposals.begin({number: pull.number, run_id: run.id, look_because: because}, now)
  return {proposal, run: await runs.update(run, {pull_number: pull.number, state: 'working'})}
}

const announce = async (desk: Desk, found: Case, {number, draft}: Pull): Promise<void> => {
  const {announced_at: announcedAt, overdue_at: overdueAt} = found.proposal
  const waitingFor = draft ? 'It’s still a draft. I’ll say more when it’s marked as ready.' : 'I’ll say what changed when its checks are done.'
  if (announcedAt === null) {
    await tell(desk, found, `${number}-announcement`, `There’s a pull request: ${linkTo(number)}\n${waitingFor}`)
    await desk.proposals.update(found.proposal, {announced_at: desk.now})
  } else if (overdueAt === null && desk.now - announcedAt >= PATIENCE) {
    await tell(desk, found, `${number}-overdue`, `After three hours, ${draft ? 'the pull request is still a draft' : 'the checks still have no result'}, so something may be stuck: ${linkTo(number)}`)
    await desk.proposals.update(found.proposal, {overdue_at: desk.now})
  }
}

/** GitHub needs a moment to prepare the merge, again each time that the main branch moves. */
const settled = async ({github}: Desk, pull: Pull): Promise<Changes> => {
  for (let attempt = 0; attempt < 5; attempt++) {
    if (attempt) await new Promise(resolve => setTimeout(resolve, 1000))
    const now = attempt ? await github.pull(pull.number) : pull
    // Everything else that's known, the checks for one, is about the commit from before.
    if (now?.sha !== pull.sha || !now.isOurs) throw new Error('The pull request changed while we looked at it')
    const changes = await github.changes(now)
    if (changes) return changes
  }
  throw new Error('GitHub hasn’t prepared the merge yet')
}

/** Does what's next about a pull request, if it came from a request: says that it's there, what it
 *  changes, and merges what needs nobody's ✅. Safe to repeat. */
export const lookAt = async (desk: Desk, number: number, isLastTry = false): Promise<void> => {
  const {github, runs, proposals} = desk
  const pull = await github.pull(number)
  if (!pull) return
  const found = await find(desk, pull)
  if (!found || found.proposal.state === 'merged') return
  if (pull.state !== 'open') return finish(desk, found, pull)
  if (found.proposal.state === 'closed') {
    // Somebody closed it, so somebody should look.
    found.proposal = await proposals.update(found.proposal, {state: 'open', look_because: found.proposal.look_because ?? 'it was closed before'})
    found.run = await runs.update(found.run, {state: 'working'})
  }

  const {sha} = pull
  const state = outcomeOf(pull, await github.checks(pull))
  if (!state) return announce(desk, found, pull)
  const changes = state === 'conflict' ? null : await settled(desk, pull) // GitHub prepares no merge with conflicts
  const outcome = state === 'passed' && changes && !canMergeFromChat(changes) ? 'look' : state
  const fingerprint = changes?.fingerprint ?? ''
  const reported = `${sha}-${fingerprint}-${outcome}`
  if (found.proposal.reported === reported) return
  const reasons = changes ? await reasonsToWait(desk, found, pull, changes) : []
  const waits = outcome === 'passed' && reasons.length > 0
  await showScreenshots(desk, found.run, sha).catch(error => console.error('Couldn’t show the screenshots', error))
  const admins = everyone(desk, mayApprove)
  const result: Result = {run: found.run.id, pull: number, sha, changes: fingerprint, outcome}
  await tell(desk, found, `${number}-${reported}`, describe(pull, found.run, changes, outcome, reasons), waits ? admins : [], {[RESULT]: result})
  const late = outcome === 'passed' && !waits ? await reasonsToWait(desk, found, pull, changes!) : []
  if (late.length)
    await tell(desk, found, `${number}-${reported}-late`, `I haven’t merged it after all, because ${late.join(', and because ')}. An admin can put a ✅ on the message above to have me do it.`, admins)
  else if (outcome === 'passed' && !waits && pull.isOurs && await merge(desk, found, pull)) {
    // Usually because something else was merged at the same moment, so everything has to be looked at anew.
    if (!isLastTry) return lookAt(desk, number, true)
    await tell(desk, found, `${number}-${reported}-refused`, 'GitHub didn’t let me merge it. An admin can put a ✅ on the message above to have me try again.', admins)
  }
  // Last, so that being cut off before the merge doesn't leave it lying there.
  await proposals.update(found.proposal, {reported})
}

/** Someone put a ✅ on `target`. It counts only on a result that asked for one, and for that commit. */
export const approve = async (desk: Desk, reaction: MatrixEvent, target: string): Promise<void> => {
  const {settings, github, matrix, runs, proposals} = desk
  const message = await matrix.event(target)
  if (message?.sender !== settings.claude) return
  const result = fields(message.content[RESULT]) as Partial<Result>
  const run = result.run && result.outcome === 'passed' ? await runs.byId(result.run) : null
  const proposal = result.pull ? await proposals.byNumber(result.pull) : null
  if (!run || !proposal || !result.sha || proposal.state === 'merged') return
  const reply = async (text: string): Promise<void> => void await say(desk, threadOf(message), `approval-${reaction.id}`, text, [reaction.sender])
  if (!mayApprove(settings.people.get(reaction.sender))) return reply('Thanks! Only an admin’s ✅ merges it, though.')
  if (run.pull_number !== result.pull) return reply('There’s a newer pull request for this, so I didn’t merge that one.')

  const pull = await github.pull(result.pull!)
  if (!pull) throw new Error('GitHub no longer shows the pull request')
  if (pull.state !== 'open') return lookAt(desk, pull.number)
  const changed = 'It has changed since that message, so I didn’t merge it. I’ll post the new result when its checks are done. Please look at that one.'
  if (pull.sha !== result.sha) return reply(changed)
  if (!pull.isOurs) return reply('The pull request no longer goes where it should, so I didn’t merge it. Please look at it on GitHub.')
  if (outcomeOf(pull, await github.checks(pull)) !== 'passed') return reply('I can’t merge it: its checks haven’t passed, or it doesn’t fit with other changes made since.')
  if ((await settled(desk, pull)).fingerprint !== result.changes) {
    await reply('The main branch has changed in a way that makes this change something else than that message says, so I didn’t merge it. Please look at the new result.')
    return lookAt(desk, pull.number)
  }
  const kept = await merge(desk, {proposal, run}, pull)
  if (kept) return reply(kept === 'changed' ? changed : 'GitHub refused to merge it. Either the pull request says why, or my app isn’t allowed into the main branch.')
}

/** Says when a merged change is live, or once that it isn't though it should be. */
export const seeIfLive = async (desk: Desk, {number}: Proposal): Promise<void> => {
  const {github, runs, proposals, now} = desk
  const proposal = await proposals.byNumber(number)
  const run = proposal?.run_id ? await runs.byId(proposal.run_id) : null
  if (!proposal?.merged_sha || proposal.merged_at === null || proposal.live_at !== null || !run) return
  const sha = proposal.merged_sha
  const [live, failed] = [await desk.liveVersion(), await github.failedDeploy()]
  const failure = failed && await github.contains(failed.sha, sha) ? failed.url : null
  if (live && await github.contains(live, sha)) {
    await tell(desk, {proposal, run}, `${sha}-live`, `It’s live. Your app takes it the next time you open it.${failure ? `\nBut the last deploy reported a problem: ${failure}` : ''}`)
    return void await proposals.update(proposal, {live_at: now})
  }
  if (proposal.deploy_failed_at !== null || (!failure && now - proposal.merged_at < PATIENCE)) return
  await tell(desk, {proposal, run}, `${sha}-failed`, failure
    ? `It’s merged, but putting it live didn’t work. The owner can see why, and try again with “Run workflow”: ${failure}`
    : 'It’s merged, but not live after three hours. Maybe putting changes live by itself is turned off. The owner can look here: '
      + `https://github.com/${REPOSITORY}/actions/workflows/deploy.yml`, everyone(desk, role => role === 'owner'))
  await proposals.update(proposal, {deploy_failed_at: now})
}

/** The hourly check: makes up for webhooks that never came, and says when a session came to nothing. */
export const catchUp = async (desk: Desk, run: Run): Promise<void> => {
  let problem: unknown = null
  try {
    const number = await desk.github.latestPull(branchOf(run)) ?? run.pull_number
    if (number !== null) return await lookAt(desk, number)
  } catch (error) {
    problem = error
  }
  // If the session said its last words in the thread, or is still at it, there's nothing to wonder about.
  if (!(run.ended_at !== null && run.said_at !== null) && run.stop_at === null && !isListening(run, desk.now) && run.state === 'working' && run.pull_number === null && run.overdue_at === null && desk.now - run.created_at >= PATIENCE) {
    await tellAsker(desk, run, 'overdue', (problem
      ? 'I can’t read GitHub, so I don’t know whether a pull request came out of this. '
      : 'No pull request has come out of this after three hours. ')
      + (run.session_url ? `The session may have a question, or an answer: ${run.session_url}` : 'It probably never started. Please ask again.'))
    await desk.runs.update(run, {overdue_at: desk.now})
  }
  if (problem) throw problem
}

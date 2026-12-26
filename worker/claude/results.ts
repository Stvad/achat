// From a pull request to a message somebody can approve, and from the approval to the merge. It may
// have come from a request in the chat, and then everything about it is said in the request's thread.
// If not, it gets a message of its own in the room.
//
// Every step looks up what's true on GitHub and says what hasn't been said yet, so a webhook that
// comes twice does no harm, and one that never comes is made up for by the hourly check.
import {everyone, inThread, mention, say, showInstead, tellAsker, threadOf, type Desk} from './desk'
import type {Changes, Checks, Pull} from './github'
import {sha256} from './hash'
import {fields, type Fields, type MatrixEvent} from './matrix'
import type {Proposal} from './proposals'
import {repair} from './repair'
import {describe, linkTo, wordsOf, type Outcome} from './report'
import type {Run} from './runs'
import {mayApprove, REPOSITORY} from './settings'
import {isListening} from './talk'
import {canMergeFromChat, sensitiveParts} from './touched'

const HOUR = 60 * 60 * 1000
const PATIENCE = 3 * HOUR
/** How many pull requests the hourly check looks at, each once and without waiting for GitHub:
 *  Cloudflare's free plan allows 50 requests to others each time. */
const LOOKS = 3
/** Said once that a request's pull request can't go in, after sessions have tried. */
const GAVE_UP = 'gave-up'
const CLOSED = 'The pull request was closed without merging, so this won’t go in.'

/** Goes along in a result, so that a ✅ on it covers one commit, and only as long as merging it does
 *  what the message says and the pull request says what it said. */
interface Result {
  pull: number
  sha: string
  changes: string
  words: string
  outcome: Outcome
}
export const RESULT = 'dev.achat.result'

/** A pull request that we follow, and the request it came from, if it did. */
interface Case {
  proposal: Proposal
  run: Run | null
}
/** Says something about a pull request, where it belongs. One that never got a message isn't talked about. */
const tell = async (desk: Desk, {proposal, run}: Case, occasion: string, body: string, alsoNotify: string[] = [], more?: Fields): Promise<void> => {
  if (run) await tellAsker(desk, run, occasion, body, alsoNotify, more)
  else if (proposal.message_id) await say(desk, proposal.message_id, `pull-${occasion}`, body, [...new Set([...everyone(desk, role => role === 'owner'), ...alsoNotify])], more)
}

const OTHERS_ABOUT = 'another request with somebody else’s words is about, and its session can reach this one’s branch'

const branchOf = (run: Run) => `claude/ask-${run.id}`
const requestOf = ({branch}: Pull) => /^claude\/ask-([0-9a-f]{12})$/.exec(branch)?.[1]

/** Why a change that passed its checks waits for a ✅. If there's nothing here, it merges by itself. */
const reasonsToWait = async ({settings, runs, now}: Desk, {proposal, run: old}: Case, pull: Pull, changes: Changes): Promise<string[]> => {
  const parts = sensitiveParts(changes)
  const run = old && (await runs.byId(old.id))! // as it is now: something may have been written meanwhile
  return [
    ...(!run ? ['it didn’t start with a request here'] : settings.people.get(run.asker) !== 'owner' ? ['somebody else than the owner asked for it'] : !settings.ownerSkipsApproval ? ['for now every change does']
      : run.stop_at === null && await runs.hasNews(run, Date.parse(pull.createdAt)) ? ['something was written in this thread since, or hasn’t reached its session, so it may not be in here'] : []),
    ...(run && run.stop_at !== null ? ['its session was told to stop'] : []),
    ...(proposal.look_because ? [proposal.look_because] : []),
    ...(run?.look_because ? [run.look_because] : proposal.look_because !== OTHERS_ABOUT && await runs.othersWordsAbout(run?.id ?? null, now) ? [OTHERS_ABOUT] : []),
    ...(parts.length ? [`it changes ${parts.join('; ')}`] : []),
  ]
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

const outcomeOf = ({conflicts, draft}: Pull, {state}: Checks): Exclude<Outcome, 'look'> | null =>
  conflicts ? 'conflict' : draft || state === 'running' ? null : state

/** Replaces what the message about a pull request without a request says. From then on, a ✅ on it does
 *  nothing. Never the other way round, a message that can be approved in place of one that can't:
 *  a ✅ may be there already, from somebody who saw something else. */
const withdraw = async (desk: Desk, proposal: Proposal, instead: string, reported: string | null = null): Promise<void> => {
  if (!proposal.message_id) return
  await showInstead(desk, proposal.message_id, `pull-${proposal.number}-${desk.now}`, instead)
  await desk.proposals.update(proposal, {reported})
}

const finish = async (desk: Desk, found: Case, pull: Pull): Promise<void> => {
  const {proposal, run} = found
  const state = pull.state === 'merged' && pull.isOurs ? 'merged' : 'closed' // not if it was merged into some other branch
  if (proposal.state === state) return
  if (state === 'merged') await tell(desk, found, `${pull.number}-merged`, 'Merged. Next, all checks run once more and it goes live, which takes five to ten minutes. I’ll say so here.')
  else if (run) await tell(desk, found, `${pull.number}-closed`, CLOSED)
  else await withdraw(desk, proposal, CLOSED)
  if (run) await desk.runs.update(run, {}) // notes that something happened with it
  // If nobody heard of it here, nobody waits to hear that it's live.
  await desk.proposals.update(proposal, state === 'merged' && (run || proposal.message_id) ? {state, merged_sha: pull.mergeCommit, merged_at: desk.now} : {state})
}

/** Merges it, or returns what kept it from that. `found` and `pull` are as they were just looked up. */
const merge = async (desk: Desk, found: Case, pull: Pull): Promise<'changed' | 'refused' | null> => {
  const outcome = await desk.github.merge(pull, found.run ? 'Asked for in the group chat.' : 'Approved in the group chat.')
  // Asked again, because GitHub also refuses what somebody else, or we a moment ago, have merged.
  const after = await desk.github.pull(pull.number)
  if (after?.state === 'merged') await finish(desk, found, after)
  else if (outcome !== 'merged') return outcome
  return null
}

/** What we know of a pull request, from now on if it's new. If a session opens another one, that takes
 *  over, but nobody has asked for a second change, so it doesn't merge by itself. Null if it isn't, or
 *  no longer, ours to follow. */
const find = async ({runs, proposals}: Desk, pull: Pull): Promise<Case | null> => {
  const {number} = pull
  const known = await proposals.byNumber(number)
  const id = known ? known.run_id : pull.isOurs && requestOf(pull)
  const run = id ? await runs.byId(id) : null
  // What was over before we knew of it needs nothing from us.
  if (!run && !known && (!pull.isOurs || pull.state !== 'open')) return null
  if ((run?.pull_number ?? 0) > number) return null
  if (known) return {proposal: known, run}
  const because = run?.state === 'failed' ? 'it was given up before' : run?.pull_number ? 'it’s another pull request for a request that had one' : null
  return {proposal: await proposals.begin({number, run_id: run?.id ?? null, look_because: because}), run}
}

/** Says that a request's pull request is there, unless it's a draft: its session says itself what it's
 *  doing. And if its result takes too long. */
const announce = async (desk: Desk, found: Case, {number, draft}: Pull): Promise<void> => {
  const {announced_at: announcedAt, overdue_at: overdueAt, seen_at: seenAt} = found.proposal
  if (announcedAt === null && !draft) {
    await tell(desk, found, `${number}-announcement`, `There’s a pull request: ${linkTo(number)}\nI’ll say what changed when its checks are done.`)
    await desk.proposals.update(found.proposal, {announced_at: desk.now})
  } else if (overdueAt === null && desk.now - seenAt! >= PATIENCE && !(draft && found.run?.stop_at)) {
    await tell(desk, found, `${number}-overdue`, `After three hours, ${draft ? 'the pull request is still a draft' : 'the checks still have no result'}, so something may be stuck: ${linkTo(number)}`)
    await desk.proposals.update(found.proposal, {overdue_at: desk.now})
  }
}

/** GitHub needs a moment to prepare the merge, again each time that the main branch moves. */
const settled = async ({github}: Desk, pull: Pull, attempts = 5): Promise<Changes> => {
  for (let attempt = 0; attempt < attempts; attempt++) {
    if (attempt) await new Promise(resolve => setTimeout(resolve, 1000))
    const now = attempt ? await github.pull(pull.number) : pull
    // Everything else that's known, the checks for one, is about the commit from before.
    if (now?.sha !== pull.sha || !now.isOurs) throw new Error('The pull request changed while we looked at it')
    const changes = await github.changes(now)
    if (changes) return changes
  }
  throw new Error('GitHub hasn’t prepared the merge yet')
}

const isAsking = ({reported}: Proposal) => /-(passed|look)$/.test(reported ?? '')

/** The message about a pull request without a request no longer counts if it has changed since. */
const seeIfOutdated = async (desk: Desk, proposal: Proposal, pull: Pull): Promise<void> => {
  const why = !pull.isOurs ? 'no longer goes into the main branch' : pull.draft ? 'is a draft again' : proposal.reported?.startsWith(`${pull.sha}-`) ? null : 'has changed'
  if (why && isAsking(proposal)) await withdraw(desk, proposal, `This no longer counts, because the pull request ${why}. I’ll post the new result when it’s ready: ${linkTo(pull.number)}`)
}

/** Posts the result of a pull request without a request, if somebody has to look. Otherwise the message
 *  that's there, if any, says something else, and nobody is notified. */
const post = async (desk: Desk, proposal: Proposal, body: string, reported: string, result: Result): Promise<void> => {
  const {message_id: before, number} = proposal
  // Whoever made it deals with those. We can't reach them, and nobody here has to know.
  if (result.outcome !== 'passed' && result.outcome !== 'look') return withdraw(desk, proposal, body, reported)
  const notify = everyone(desk, role => (result.outcome === 'passed' ? mayApprove(role) : role === 'owner'))
  // `before` is in there, because the same result can be right again after another.
  const id = await desk.matrix.send(`claude-pull-${number}-${reported}-${before ?? ''}`, {msgtype: 'm.text', body, 'm.mentions': notify.length ? {user_ids: notify} : {}, [RESULT]: result})
  await desk.proposals.update(proposal, {message_id: id, reported})
  // Only for tidiness: a ✅ on the old one is for what it was about, and that's compared.
  if (before) await showInstead(desk, before, `pull-${number}-newer-${desk.now}`, `There’s a newer result for this one: ${linkTo(number)}`).catch(error => console.error('Couldn’t replace an old result', error))
}

/** Says a request's result in its thread, and merges it if it needs nobody's ✅. */
const answer = async (desk: Desk, found: Case & {run: Run}, pull: Pull, changes: Changes | null, reasons: string[], body: string, reported: string, result: Result, isLastTry: boolean): Promise<void> => {
  const {number} = pull
  const mayMerge = result.outcome === 'passed' && !reasons.length
  await showScreenshots(desk, found.run, pull.sha).catch(error => console.error('Couldn’t show the screenshots', error))
  const admins = everyone(desk, mayApprove)
  await tell(desk, found, `${number}-${reported}`, body, result.outcome === 'passed' && reasons.length ? admins : [], {[RESULT]: result})
  const late = mayMerge ? await reasonsToWait(desk, found, pull, changes!) : []
  if (late.length)
    await tell(desk, found, `${number}-${reported}-late`, `I haven’t merged it after all, because ${late.join(', and because ')}. An admin can put a ✅ on the message above to have me do it.`, admins)
  else if (mayMerge && pull.isOurs && await merge(desk, found, pull)) {
    // Usually because something else was merged at the same moment, so everything has to be looked at anew.
    if (!isLastTry) return lookAt(desk, number, {isLastTry: true})
    await tell(desk, found, `${number}-${reported}-refused`, 'GitHub didn’t let me merge it. An admin can put a ✅ on the message above to have me try again.', admins)
  }
  // Last, so that being cut off before the merge doesn't leave it lying there.
  await desk.proposals.update(found.proposal, {reported})
}

/** Does what's next about a pull request: says that it's there, what it changes, and merges what needs
 *  nobody's ✅. Safe to repeat. `attempts`: how often to ask GitHub for the merge it prepares. */
export const lookAt = async (desk: Desk, number: number, {attempts = 5, isLastTry = false} = {}): Promise<void> => {
  const {github, proposals} = desk
  const pull = await github.pull(number)
  const found = pull && await find(desk, pull)
  if (!found || found.proposal.state === 'merged') return
  const {run} = found
  found.proposal = await proposals.update(found.proposal, {looked_at: desk.now, is_draft: pull.draft ? 1 : 0, ...(found.proposal.seen_sha !== pull.sha && {seen_sha: pull.sha, seen_at: desk.now, overdue_at: null})})
  if (pull.state !== 'open') return finish(desk, found, pull)
  // Somebody closed it, so somebody should look.
  if (found.proposal.state === 'closed') found.proposal = await proposals.update(found.proposal, {state: 'open', look_because: found.proposal.look_because ?? 'it was closed before'})

  // Noted for good: a session with somebody else's words can have written to this branch, whatever comes later.
  if (!found.proposal.look_because && await desk.runs.othersWordsAbout(run?.id ?? null, desk.now)) found.proposal = await proposals.update(found.proposal, {look_because: OTHERS_ABOUT})

  const checks = await github.checks(pull)
  // And one whose session has left it as a draft isn't finished, so nobody else goes on with it by themselves.
  const isAbandoned = pull.draft && !(run && isListening(run, desk.now))
  const state = isAbandoned || (!run && !pull.isOurs) ? null : outcomeOf(pull, checks)
  if (!state) return run ? announce(desk, found, pull) : seeIfOutdated(desk, found.proposal, pull)
  if (run && state !== 'passed') {
    if (found.proposal.reported?.endsWith(GAVE_UP)) return
    const why = await repair(desk, run, found.proposal, pull, state, checks.url)
    if (!why) return
    const [occasion, body] = [`${number}-${pull.sha}-${GAVE_UP}`, `${describe(pull, run, null, state, [], why)}`]
    if ((await desk.runs.byId(run.id))!.stop_at === null) await tell(desk, found, occasion, body)
    else await mention(desk, run, occasion, body)
    return void await proposals.update(found.proposal, {reported: `${pull.sha}-${GAVE_UP}`})
  }
  const changes = state === 'conflict' ? null : await settled(desk, pull, attempts) // GitHub prepares no merge with conflicts
  const outcome = state === 'passed' && changes && !canMergeFromChat(changes) ? 'look' : state
  const result: Result = {pull: number, sha: pull.sha, changes: changes?.fingerprint ?? '', words: await sha256(wordsOf(pull)), outcome}
  // The words only matter to somebody who may approve them.
  const reported = [pull.sha, result.changes, ...(outcome === 'passed' ? [result.words] : []), outcome].join('-')
  // Only now is it certain: a pull request that has just got a conflict looks as if it had passed.
  if (run && found.proposal.fresh_at !== desk.now) found.proposal = await proposals.update(found.proposal, {fresh_at: desk.now})
  if (found.proposal.reported === reported) return
  const reasons = changes ? await reasonsToWait(desk, found, pull, changes) : []
  const body = describe(pull, run, changes, outcome, reasons)
  return run ? answer(desk, {...found, run}, pull, changes, reasons, body, reported, result, isLastTry) : post(desk, found.proposal, body, reported, result)
}

/** Looks, and has it tried again soon if that fails, usually because GitHub is still working something
 *  out. It never tells us anything twice. */
export const look = async (desk: Desk, number: number, options?: Parameters<typeof lookAt>[2]): Promise<void> => {
  try {
    await lookAt(desk, number, options)
  } catch (error) {
    await desk.proposals.lookAgain(number, desk.now)
    throw error
  }
  await desk.proposals.looked(number)
}

/** What to tell somebody who put a ✅ on a message that can't be approved. Null if there's nothing to say,
 *  because it has just been merged, by the same ✅ perhaps, and Claude has said so. */
const whatInstead = async ({settings, runs, proposals}: Desk, message: MatrixEvent, sentAt: number): Promise<string | null> => {
  const thread = threadOf(message)
  // Outside of threads, all that Claude writes is about one pull request, and has its link.
  const [, linked] = thread === message.id ? /\/pull\/(\d+)\b/.exec(String(message.content.body)) ?? [] : []
  const number = linked ? Number(linked) : (await runs.inThread(thread)).findLast(run => run.pull_number !== null)?.pull_number
  const proposal = number ? await proposals.byNumber(number) : await proposals.byMessage(thread)
  if (!proposal) return 'There’s nothing to merge here yet. When there is, I’ll post a message that asks for a ✅.'
  const {state, reported, merged_at: mergedAt, message_id: latest} = proposal
  if (state === 'merged') return (mergedAt ?? 0) < sentAt ? 'It’s merged already.' : null
  if (state === 'closed') return 'Its pull request was closed without merging, so there’s nothing to merge.'
  if (reported?.endsWith('-passed'))
    return latest ? `Please put it on the latest message about this one: https://matrix.to/#/${settings.room}/${latest}` : 'Please put it on the latest message in this thread that begins with “Ready, and the checks passed”.'
  if (reported?.endsWith('-look')) return `A ✅ can’t merge it. Somebody has to read it and merge it from the owner’s computer: ${linkTo(proposal.number)}`
  if (reported?.endsWith(GAVE_UP)) return 'It can’t go in as it is, and sessions couldn’t put that right. Write “@Claude …” here with what to do.'
  return 'Its result isn’t there yet. I’ll post a message that asks for a ✅ when its checks have passed.'
}

/** Someone put a ✅ on `target`. It counts only on a result that asked for one, and for that commit.
 *  Whoever may approve gets an answer, whatever comes of it. */
export const approve = async (desk: Desk, reaction: MatrixEvent, target: string): Promise<void> => {
  const {settings, matrix, proposals} = desk
  const message = await matrix.event(target)
  if (message?.sender !== settings.claude) return
  const result = fields(message.content[RESULT]) as Partial<Result>
  const isResult = result.outcome === 'passed' && result.pull !== undefined && result.sha !== undefined
  const known = result.pull === undefined ? null : await proposals.byNumber(result.pull)
  const reply = async (text: string, occasion = 'approval'): Promise<void> => void await say(desk, threadOf(message), `${occasion}-${reaction.id}`, text, [reaction.sender])
  if (!mayApprove(settings.people.get(reaction.sender))) return isResult && known?.state !== 'merged' ? reply('Thanks! Only an admin’s ✅ merges it, though.') : undefined
  if (!isResult || known?.state === 'merged' || known?.state === 'closed') {
    const instead = await whatInstead(desk, message, reaction.sentAt)
    return instead === null ? undefined : reply(instead)
  }

  // At once, because the rest takes a while.
  await matrix.react(`claude-approving-${reaction.id}`, target, '👀').catch(() => {})
  try {
    await mergeIfApproved(desk, message, result as Result, known, reply)
  } catch (error) {
    // The homeserver pushes it again, and at last `pushed` says that it didn't work.
    await reply('I’ve seen your ✅, but something I need isn’t ready. I’ll keep trying for five minutes.', 'approval-later').catch(() => {})
    throw error
  }
}

/** `known`: what we had noted about the pull request. */
const mergeIfApproved = async (desk: Desk, message: MatrixEvent, result: Result, known: Proposal | null, reply: (text: string) => Promise<void>): Promise<void> => {
  const {github, runs, proposals} = desk

  const latest = known?.run_id ? (await runs.byId(known.run_id))?.pull_number ?? 0 : 0
  const replaced = 'There’s a newer pull request for this, so I didn’t merge that one.'
  if (latest > result.pull) return reply(replaced)

  const pull = await github.pull(result.pull)
  if (!pull) throw new Error('GitHub no longer shows the pull request')
  if (pull.state !== 'open') return lookAt(desk, pull.number)
  const found = await find(desk, pull)
  if (!found) return reply(replaced)
  const changed = 'It has changed since that message, so I didn’t merge it. I’ll post the new result when its checks are done. Please look at that one.'
  if (pull.sha !== result.sha) return reply(changed)
  if (!pull.isOurs) return reply('The pull request no longer goes where it should, so I didn’t merge it. Please look at it on GitHub.')
  if (outcomeOf(pull, await github.checks(pull)) !== 'passed') {
    await reply(`I can’t merge it now: its checks haven’t passed, or it doesn’t fit with other changes made since. ${found.run && found.run.stop_at !== null ? 'Its session was told to stop. To go on, write “@Claude …” here.' : 'I’ll post the new result when that has changed.'}`)
    // The reply is what the ✅ was about. A failure here must not have the homeserver push it again.
    return look(desk, pull.number).catch(error => console.error('Couldn’t have it repaired', error))
  }
  const lookAgain = async (why: string) => {
    await reply(`${why}, so I didn’t merge it. Please look at the new result.`)
    return lookAt(desk, pull.number)
  }
  const changes = await settled(desk, pull)
  if (changes.fingerprint !== result.changes) return lookAgain('The main branch has changed in a way that makes this change something else than that message says')
  if (result.words !== await sha256(wordsOf(pull))) return lookAgain('Its title or description has changed since that message')
  // The rules for this may be stricter than when the message was written.
  if (!canMergeFromChat(changes)) return lookAgain('A ✅ can no longer merge what it changes')
  // Where it was approved is where to say what becomes of it, also if we couldn't note that we posted it.
  if (!found.run) found.proposal = {...found.proposal, message_id: await proposals.movedTo(pull.number, message.id)}
  const kept = await merge(desk, found, pull)
  if (kept) return reply(kept === 'changed' ? changed : 'GitHub refused to merge it. Either the pull request says why, or my app isn’t allowed into the main branch.')
}

/** Says when a merged change is live, or once that it isn't though it should be. */
export const seeIfLive = async (desk: Desk, number: number): Promise<void> => {
  const {github, runs, proposals, now} = desk
  const proposal = await proposals.byNumber(number)
  if (!proposal?.merged_sha || proposal.merged_at === null || proposal.live_at !== null) return
  const found = {proposal, run: proposal.run_id === null ? null : await runs.byId(proposal.run_id)}
  const sha = proposal.merged_sha
  const [live, failed] = [await desk.liveVersion(), await github.failedDeploy()]
  const failure = failed && await github.contains(failed.sha, sha) ? failed.url : null
  if (live && await github.contains(live, sha)) {
    await tell(desk, found, `${sha}-live`, `It’s live. Your app takes it the next time you open it.${failure ? `\nBut the last deploy reported a problem: ${failure}` : ''}`)
    return void await proposals.update(proposal, {live_at: now})
  }
  if (proposal.deploy_failed_at !== null || (!failure && now - proposal.merged_at < PATIENCE)) return
  await tell(desk, found, `${sha}-failed`, failure
    ? `It’s merged, but putting it live didn’t work. The owner can see why, and try again with “Run workflow”: ${failure}`
    : 'It’s merged, but not live after three hours. Maybe putting changes live by itself is turned off. The owner can look here: '
      + `https://github.com/${REPOSITORY}/actions/workflows/deploy.yml`, everyone(desk, role => role === 'owner'))
  await proposals.update(proposal, {deploy_failed_at: now})
}

/** For the hourly check, which makes up for webhooks that never came: pull requests that something may
 *  have happened with, those first that we haven't looked at for the longest time. And the requests
 *  that have a pull request, looked at or not. */
export const worthALook = async ({github, runs, proposals}: Desk): Promise<{numbers: number[]; requests: Set<string>}> => {
  const pulls = (await github.recentPulls()).filter(({isOurs}) => isOurs)
  const known = new Map((await proposals.among(pulls.map(({number}) => number))).map(proposal => [proposal.number, proposal]))
  const requests = new Map((await runs.among(pulls.flatMap(pull => requestOf(pull) ?? []))).map(run => [run.id, run]))
  // What `lookAt` would pass over must not be in here. It would be in the way each time.
  const numbers = pulls.filter(pull => {
    const [proposal, run] = [known.get(pull.number), requests.get(requestOf(pull) ?? '')]
    if (run && (run.pull_number ?? 0) > pull.number) return false // replaced by a newer one
    return pull.state === 'open' || (proposal ? pull.state !== proposal.state : run !== undefined)
  }).map(({number}) => number)
  const lookedAt = (number: number) => known.get(number)?.looked_at ?? 0
  return {numbers: numbers.sort((a, b) => lookedAt(a) - lookedAt(b)).slice(0, LOOKS), requests: new Set(requests.keys())}
}

/** Says once when a request came to nothing. `requests`: those that have a pull request. Null if GitHub doesn't answer. */
export const catchUp = async (desk: Desk, run: Run, requests: Set<string> | null): Promise<void> => {
  if (run.state !== 'working' || run.pull_number !== null || requests?.has(run.id) || run.overdue_at !== null || desk.now - run.created_at < PATIENCE) return
  // If the session said its last words in the thread, or is still at it, there's nothing to wonder about.
  if ((run.ended_at !== null && run.said_at !== null) || run.stop_at !== null || isListening(run, desk.now)) return
  await tellAsker(desk, run, 'overdue', (requests
    ? 'No pull request has come out of this after three hours. '
    : 'I can’t read GitHub, so I don’t know whether a pull request came out of this. ')
    + (run.session_url ? `The session may have a question, or an answer: ${run.session_url}` : 'It probably never started. Please ask again.'))
  await desk.runs.update(run, {overdue_at: desk.now})
}

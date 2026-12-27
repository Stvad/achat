// From a pull request to a message somebody can approve, and from the approval to the merge. It may
// have come from a request in the chat, and then everything about it is said in the request's thread.
// If not, it gets a message of its own in the room.
//
// Every step looks up what's true on GitHub and says what hasn't been said yet, so a webhook that
// comes twice does no harm, and one that never comes is made up for by the hourly check.
import type {Approved} from '../../merge/door'
import {everyone, inThread, mention, quotedBy, say, showInstead, tellAsker, threadOf, type Desk} from './desk'
import {end, isUnsettled, judge, keyOf, onlyWaitsForChecks, showOffer, whyOver, type State} from './early'
import type {Changes, Checks, Pull} from './github'
import {foundOf, type Found} from './found'
import {sha256} from './hash'
import {fields, type Fields, type MatrixEvent} from './matrix'
import type {Proposal} from './proposals'
import {repair} from './repair'
import {around, brief, describe, linkTo, readAndMerge, wordsOf, type Outcome} from './report'
import type {Run} from './runs'
import {mayApprove, REPOSITORY} from './settings'
import {isListening} from './talk'
import {approverOf, mayMerge, sensitiveParts, whyNoButton} from './touched'
import {inWords, quotedIn, withoutQuotes} from './words'

const HOUR = 60 * 60 * 1000
const PATIENCE = 3 * HOUR
/** How many pull requests the hourly check looks at. Each takes about ten requests to others, and
 *  Cloudflare's free plan allows 50 each time. */
const LOOKS = 3
/** Said once that a request's pull request can't go in, after sessions have tried. */
const GAVE_UP = 'gave-up'
const CLOSED = 'The pull request was closed without merging, so this won’t go in.'

/** Goes along in a result, so that a ✅ on it covers one commit, and only as long as merging it does
 *  what the message says and the pull request says what it said. */
interface Result extends Approved {
  outcome: Outcome
  /** The message has asked since before the checks passed, so it counts only as long as it's the one that asks. */
  early?: true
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

const OTHERS_ABOUT = 'another request with somebody else’s words or a link is about, and its session can reach this one’s branch'

/** Where the owner can merge it with a passkey, or null. */
const buttonFor = ({mergePage}: Desk, number: number, changes: Changes | null): string | null => (mergePage && changes && !whyNoButton(changes) ? `${mergePage}${number}` : null)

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

const outcomeOf = ({conflicts, draft}: Pull, {state}: Checks): State =>
  conflicts ? 'conflict' : draft || state === 'running' ? null : state

/** Changes a message about a pull request, but not what it quotes: that's still there to read, in place of
 *  the one block that `instead` quotes. */
const showAround = async (desk: Desk, id: string, occasion: string, instead: string): Promise<void> => {
  const words = await quotedBy(desk, id)
  await showInstead(desk, id, `pull-${occasion}-${desk.now}`, words ? instead.replace(quotedIn(instead), () => words) : instead)
}

/** Replaces what the message about a pull request without a request says. From then on, a ✅ on it does
 *  nothing. Never the other way round, a message that can be approved in place of one that can't:
 *  a ✅ may be there already, from somebody who saw something else. */
const withdraw = async (desk: Desk, proposal: Proposal, instead: string, reported: string | null = null): Promise<void> => {
  if (!proposal.message_id) return
  await showAround(desk, proposal.message_id, String(proposal.number), instead)
  await desk.proposals.update(proposal, {reported})
}

/** What the message that asked says at its end was about the time before. The rest stays, to read later what
 *  was merged, if it was that. */
const sayMerged = async (desk: Desk, run: Run, {number, offer_id: offer, reported}: Proposal, pull: Pull): Promise<void> => {
  const isWhatItSaid = reported?.startsWith(`${pull.sha}-`) && reported.includes(`-${await sha256(wordsOf(pull))}-`)
  const message = isWhatItSaid && await desk.matrix.event(offer!)
  const body = message && typeof message.content.body === 'string' ? [...message.content.body.split('\n\n').slice(0, -1), 'It’s merged.'].join('\n\n')
    : around(number, await quotedBy(desk, offer!), 'This no longer counts, because it has changed since, and that was merged.')
  await showInstead(desk, offer!, `${run.id}-${number}-merged`, body)
}

const finish = async (desk: Desk, found: Case, pull: Pull, device: string | null = null): Promise<void> => {
  const {proposal, run} = found
  const state = pull.state === 'merged' && pull.isOurs ? 'merged' : 'closed' // not if it was merged into some other branch
  if (proposal.state === state) return
  // Before anything can fail, because it may be open again by the next time.
  if (run && proposal.offer_id && state === 'closed') found.proposal = await end(desk, run, proposal, 'the pull request was closed')
  // Asked now, because it was noted before GitHub merged it, but maybe after `proposal` was read.
  const signed = state === 'merged' ? device ?? await desk.proposals.signerOf(pull.number, pull.sha) : null
  // The owner has to hear of that, whatever was said before: somebody else may have had their device.
  if (signed && !run && !proposal.message_id) proposal.message_id = await desk.proposals.movedTo(pull.number,
    await desk.matrix.send(`claude-signed-${pull.number}`, {msgtype: 'm.text', body: linkTo(pull.number), 'm.mentions': {}}))
  if (state === 'merged') await tell(desk, found, `${pull.number}-merged${signed ? `-${signed}` : ''}`, `${signed ? `Merged: #${pull.number}, which the owner approved with their passkey on ${signed}.` : 'Merged.'} It goes live in a few minutes, and I’ll say so here.`, signed ? everyone(desk, role => role === 'owner') : [])
  else if (run) await tell(desk, found, `${pull.number}-${proposal.announced_at}-closed`, CLOSED)
  else await withdraw(desk, proposal, brief(pull, CLOSED))
  if (run) await desk.runs.update(run, {}) // notes that something happened with it
  if (run && proposal.offer_id && state === 'merged') await sayMerged(desk, run, proposal, pull).catch(error => console.error('Couldn’t say in the message that it’s merged', error))
  if (!run && proposal.message_id && state === 'merged') await showAround(desk, proposal.message_id, `${pull.number}-merged`, brief(pull, 'It’s merged.')).catch(error => console.error('Couldn’t say in the message that it’s merged', error))
  // If nobody heard of it here, nobody waits to hear that it's live.
  await desk.proposals.update(found.proposal, {state, ...(state === 'merged' && (run || proposal.message_id) && {merged_sha: pull.mergeCommit, merged_at: desk.now}), ...(run && {offer_id: null, ended_because: null})})
  if (run) await desk.proposals.forgetApprovals(pull.number)
}

/** Merges it, or returns what kept it from that. `found` and `pull` are as they were just looked up.
 *  `device`: whose signature approved it, if one did. */
const merge = async (desk: Desk, found: Case, pull: Pull, device: string | null = null): Promise<'changed' | 'refused' | null> => {
  // Its description can change while we look at what merging does.
  const latest = await desk.github.pull(pull.number)
  if (latest?.state === 'open' && (latest.draft || !latest.isOurs || latest.sha !== pull.sha || wordsOf(latest) !== wordsOf(pull))) return 'changed'
  // Before merging: GitHub's webhook may be faster than the rest of this, and then `finish` there has to say it.
  if (device !== null) await desk.proposals.sign(pull.number, pull.sha, device)
  const outcome = await desk.github.merge(pull, device ? 'Approved with the owner’s passkey.' : found.run ? 'Asked for in the group chat.' : 'Approved in the group chat.')
  // Again, because another signature for the same commit can have replaced the note, or taken it back. If the rest
  // fails, whoever looks next has to know.
  if (outcome === 'merged' && device !== null) await desk.proposals.sign(pull.number, pull.sha, device)
  // Asked again, because GitHub also refuses what somebody else, or we a moment ago, have merged.
  const after = await desk.github.pull(pull.number)
  if (after?.state === 'merged') await finish(desk, found, after, outcome === 'merged' ? device : null)
  else if (outcome !== 'merged') {
    if (device !== null) await desk.proposals.unsign(pull.number, pull.sha, device)
    return outcome
  }
  return null
}

/** Asks for a ✅ on a request's pull request while its checks still run, and says when there is one. All in
 *  one message, which goes on to say that they passed. */
const askEarly = async (desk: Desk, found: Case & {run: Run}, pull: Pull, changes: Changes, now: Approved, isApproved: boolean): Promise<void> => {
  const {proposal, run} = found
  const outcome = isApproved ? 'approved' : 'running'
  const reported = `${keyOf(now)}-${outcome}`
  if (proposal.reported === reported || !approverOf(changes)) return
  if (proposal.reported === `${keyOf(now)}-passed` && !isApproved) return // they run again after they passed
  const reasons = await reasonsToWait(desk, found, pull, changes)
  if (!reasons.length) return
  const body = describe(pull, run, changes, outcome, reasons)
  const result = {[RESULT]: {...now, outcome, early: true} satisfies Result}
  if (proposal.offer_id) {
    found.proposal = await showOffer(desk, run, proposal, body, reported, result)
    return
  }
  if (await isUnsettled(desk, run, proposal)) return
  await showScreenshots(desk, run, pull.sha).catch(error => console.error('Couldn’t show the screenshots', error))
  // With when we last asked, because the same words can be right again after a message that no longer counts.
  const id = await tellAsker(desk, run, `${pull.number}-${proposal.announced_at}-${reported}`, body, everyone(desk, role => mayMerge(role, changes)), result)
  if (await desk.proposals.beginOffer(proposal, id, reported, desk.now)) {
    found.proposal = {...proposal, offer_id: id, reported, announced_at: desk.now}
    return
  }
  // Another look has said something meanwhile: the same, and then it's the same message, or how the checks ended.
  found.proposal = (await desk.proposals.byNumber(pull.number))!
  if (found.proposal.offer_id !== id) await showInstead(desk, id, `${run.id}-${pull.number}-overtaken-${desk.now}`, around(pull.number, quotedIn(body), 'This doesn’t count, because I’ve posted something else about it meanwhile.'))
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
    if (found.run) await mention(desk, found.run, `${number}-announcement`, `There’s a pull request: ${linkTo(number)}\nI’ll say what changed when its checks are done.`)
    await desk.proposals.update(found.proposal, {announced_at: desk.now})
  } else if (overdueAt === null && desk.now - seenAt! >= PATIENCE && !(draft && found.run?.stop_at)) {
    await tell(desk, found, `${number}-overdue`, `Something may be stuck: after three hours, ${draft ? 'the pull request is still a draft' : 'the checks still have no result'}. ${linkTo(number)}`)
    await desk.proposals.update(found.proposal, {overdue_at: desk.now})
  }
}

const isAsking = ({reported}: Proposal) => /-(passed|look)$/.test(reported ?? '')

/** The message about a pull request without a request no longer counts if it has changed since. */
const seeIfOutdated = async (desk: Desk, proposal: Proposal, pull: Pull): Promise<void> => {
  const why = !pull.isOurs ? 'no longer goes into the main branch' : pull.draft ? 'is a draft again' : proposal.reported?.startsWith(`${pull.sha}-`) ? null : 'has changed'
  if (why && isAsking(proposal)) await withdraw(desk, proposal, brief(pull, `Not ready for review right now: the pull request ${why}. I’ll post it again when it’s ready.`))
}

/** Posts the result of a pull request without a request, if somebody has to look. Otherwise the message
 *  that's there, if any, says something else, and nobody is notified. */
const post = async (desk: Desk, proposal: Proposal, pull: Pull, changes: Changes | null, body: string, reported: string, result: Result): Promise<void> => {
  const {message_id: before, number} = proposal
  // Whoever made it deals with those. We can't reach them, and nobody here has to know.
  if (result.outcome !== 'passed' && result.outcome !== 'look') return withdraw(desk, proposal, body, reported)
  const notify = everyone(desk, role => (result.outcome === 'passed' ? mayMerge(role, changes!) : role === 'owner'))
  // `before` is in there, because the same result can be right again after another.
  const id = await desk.matrix.send(`claude-pull-${number}-${reported}-${before ?? ''}`, {msgtype: 'm.text', ...inWords(body), 'm.mentions': notify.length ? {user_ids: notify} : {}, [RESULT]: result})
  await desk.proposals.update(proposal, {message_id: id, reported})
  // Only for tidiness: a ✅ on the old one is for what it was about, and that's compared.
  if (before) await showAround(desk, before, `${number}-newer`, brief(pull, 'There’s a newer result for this one, linked below.', `https://matrix.to/#/${desk.settings.room}/${id}`)).catch(error => console.error('Couldn’t replace an old result', error))
}

/** Says a request's result in its thread, and merges it if it needs nobody's ✅. */
const answer = async (desk: Desk, found: Case & {run: Run}, pull: Pull, changes: Changes | null, reasons: string[], body: string, reported: string, result: Result, isLastTry: boolean): Promise<void> => {
  const {number} = pull
  const mergesItself = result.outcome === 'passed' && !reasons.length
  if (found.proposal.offer_id && !mergesItself) return void await showOffer(desk, found.run, found.proposal, body, reported, {[RESULT]: {...result, early: true}})
  if (found.proposal.offer_id) found.proposal = await end(desk, found.run, found.proposal, 'it needs no ✅ any more')
  await showScreenshots(desk, found.run, pull.sha).catch(error => console.error('Couldn’t show the screenshots', error))
  const approvers = changes ? everyone(desk, role => mayMerge(role, changes)) : []
  // With when we last said something, because the same can be true again after something else was.
  const occasion = `${number}-${found.proposal.announced_at}-${reported}`
  await tell(desk, found, occasion, body, result.outcome === 'look' ? everyone(desk, role => role === 'owner') : result.outcome === 'passed' && reasons.length ? approvers : [], {[RESULT]: result})
  const late = mergesItself ? await reasonsToWait(desk, found, pull, changes!) : []
  if (late.length)
    await tell(desk, found, `${occasion}-late`, `I haven’t merged it after all, because ${late.join(', and because ')}. An admin can put a ✅ on the message above to have me do it.`, approvers)
  else if (mergesItself && pull.isOurs && await merge(desk, found, pull)) {
    // Usually because something else was merged at the same moment, so everything has to be looked at anew.
    if (!isLastTry) return lookAt(desk, number, {isLastTry: true})
    await tell(desk, found, `${occasion}-refused`, 'GitHub didn’t let me merge it. An admin can put a ✅ on the message above to have me try again.', approvers)
  }
  // Last, so that being cut off before the merge doesn't leave it lying there.
  await desk.proposals.update(found.proposal, {reported, announced_at: desk.now})
}

/** Does what's next about a pull request: says that it's there, what it changes, and merges what needs
 *  nobody's ✅. Safe to repeat. */
export const lookAt = async (desk: Desk, number: number, {isLastTry = false} = {}): Promise<void> => {
  const {github, proposals} = desk
  const pull = await github.pull(number)
  const found = pull && await find(desk, pull)
  if (!found || found.proposal.state === 'merged') return
  const {run} = found
  found.proposal = await proposals.update(found.proposal, {looked_at: desk.now, is_draft: pull.draft ? 1 : 0, ...(found.proposal.seen_sha !== pull.sha && {seen_sha: pull.sha, seen_at: desk.now, overdue_at: null})})
  if (run) for (const old of await proposals.replacedOffers(run.id, number)) await end(desk, run, old, 'there’s a newer pull request for this')
  if (pull.state !== 'open') return finish(desk, found, pull)
  // Somebody closed it, so somebody should look.
  if (found.proposal.state === 'closed') found.proposal = await proposals.update(found.proposal, {state: 'open', reported: null, look_because: found.proposal.look_because ?? 'it was closed before'})

  // Noted for good: a session with somebody else's words can have written to this branch, whatever comes later.
  if (!found.proposal.look_because && await desk.runs.othersWordsAbout(run?.id ?? null, desk.now)) found.proposal = await proposals.update(found.proposal, {look_because: OTHERS_ABOUT})

  const checks = await github.checks(pull)
  // About a draft without a request nobody hears anything. And one whose session has left it isn't
  // finished, so nobody else goes on with it by themselves.
  const isAbandoned = pull.draft && !(run && isListening(run, desk.now))
  const soFar = isAbandoned || (!run && !pull.isOurs) ? null : outcomeOf(pull, checks)
  const merged = (soFar === 'passed' && pull.isOurs) || (run && onlyWaitsForChecks(pull, checks)) ? await github.changes(pull) : null
  // It changes nothing, so maybe another look has just merged it, and then it's not as it was above.
  if (merged && merged !== 'conflict' && !merged.count && (await github.pull(number))?.state !== 'open') return lookAt(desk, number, {isLastTry})
  const [state, changes] = merged === 'conflict' ? ['conflict' as const, null] : [soFar, merged]
  const words = await sha256(wordsOf(pull))
  const canBeMerged = state === 'passed' && changes && JSON.stringify(foundOf(pull, changes, words, found.proposal.seen_at!)) || null
  if (found.proposal.found !== canBeMerged) found.proposal = await proposals.update(found.proposal, {found: canBeMerged})
  const now: Approved = {pull: number, sha: pull.sha, changes: changes?.fingerprint ?? '', words}
  if (run) {
    const proposal = found.proposal = (await proposals.byNumber(number))! // a ✅ or another look may have come meanwhile
    if (proposal.state === 'merged') return
    const approvals = proposal.offer_id ? (await proposals.approvals(number)).filter(({about}) => about === keyOf(now)) : []
    const why = proposal.offer_id && (whyOver(proposal, pull, state, changes, now)
      ?? ((await desk.matrix.event(proposal.offer_id))?.original[RESULT] ? null : 'my message was deleted'))
    const verdict = !why && approvals.length && changes ? await judge(desk, run.thread_id, approvals, changes) : null
    if (why || verdict === 'objected') found.proposal = await end(desk, run, proposal, why || 'something was written here since')
    if (verdict === 'approved' && state === 'passed') {
      // Another look may have ended it while this one read the room.
      if (!await proposals.moveOffer(proposal, proposal.reported)) throw new Error('Another look was faster')
      if (!await merge(desk, found, pull)) return
      // As in `answer`.
      if (!isLastTry) return lookAt(desk, number, {isLastTry: true})
      found.proposal = await end(desk, run, proposal, 'GitHub refused')
    }
    if (!state && changes) await askEarly(desk, found as Case & {run: Run}, pull, changes, now, verdict === 'approved')
  }
  if (!state) return run ? announce(desk, found, pull) : seeIfOutdated(desk, found.proposal, pull)
  if (!pull.isOurs) throw new Error('A request’s pull request goes somewhere else')
  if (run && state !== 'passed') {
    if (found.proposal.reported?.endsWith(GAVE_UP)) return
    if (isAsking(found.proposal)) found.proposal = await proposals.update(found.proposal, {reported: null}) // so that it's said again when it's true again
    const why = await repair(desk, run, found.proposal, pull, state, checks.url)
    if (!why) return
    const [occasion, body] = [`${number}-${found.proposal.announced_at}-${pull.sha}-${GAVE_UP}`, describe(pull, run, null, state, [], {next: why})]
    if ((await desk.runs.byId(run.id))!.stop_at === null) await tell(desk, found, occasion, body)
    else await mention(desk, run, occasion, body)
    return void await proposals.update(found.proposal, {reported: `${pull.sha}-${GAVE_UP}`, announced_at: desk.now})
  }
  const outcome = state === 'passed' && changes && !approverOf(changes) ? 'look' : state
  const result: Result = {...now, outcome}
  // The words only matter to somebody who may approve them.
  const reported = outcome === 'passed' ? `${keyOf(now)}-passed` : [pull.sha, now.changes, outcome].join('-')
  // Only now is it certain: a pull request that has just got a conflict looks as if it had passed.
  if (run && found.proposal.fresh_at !== desk.now) found.proposal = await proposals.update(found.proposal, {fresh_at: desk.now})
  if (found.proposal.reported === reported) return
  const reasons = changes ? await reasonsToWait(desk, found, pull, changes) : []
  const body = describe(pull, run, changes, outcome, reasons, {button: buttonFor(desk, number, changes)})
  return run ? answer(desk, {...found, run}, pull, changes, reasons, body, reported, result, isLastTry) : post(desk, found.proposal, pull, changes, body, reported, result)
}

/** Looks, and has it tried again soon if that fails, usually because GitHub is still working something
 *  out. It never tells us anything twice. */
export const look = async (desk: Desk, number: number): Promise<void> => {
  try {
    await lookAt(desk, number)
  } catch (error) {
    await desk.proposals.lookAgain(number, desk.now)
    throw error
  }
  await desk.proposals.looked(number)
}

/** What to tell somebody who put a ✅ on a message that can't be approved. Null if there's nothing to say,
 *  because it has just been merged, by the same ✅ perhaps, and Claude has said so. */
const whatInstead = async ({settings, runs, proposals, mergePage}: Desk, message: MatrixEvent, sentAt: number): Promise<string | null> => {
  const thread = threadOf(message)
  // Outside of threads, all that Claude writes is about one pull request, and has its link. What it quotes may have others.
  const [, linked] = thread === message.id ? /\/pull\/(\d+)\b/.exec(withoutQuotes(String(message.content.body))) ?? [] : []
  const number = linked ? Number(linked) : (await runs.inThread(thread)).findLast(run => run.pull_number !== null)?.pull_number
  const proposal = number ? await proposals.byNumber(number) : await proposals.byMessage(thread)
  if (!proposal) return 'There’s nothing to merge here yet. When there is, I’ll post a message that asks for a ✅.'
  const {state, reported, merged_at: mergedAt, message_id: latest} = proposal
  if (state === 'merged') return (mergedAt ?? 0) < sentAt ? 'It’s merged already.' : null
  if (state === 'closed') return 'Its pull request was closed without merging, so there’s nothing to merge.'
  if (/-(passed|running|approved)(-unshown)?$/.test(reported ?? ''))
    return latest ? `Please put it on the latest message about this one: https://matrix.to/#/${settings.room}/${latest}` : 'Please put it on the latest message in this thread that asks for a ✅.'
  if (reported?.endsWith('-look')) {
    const problem = proposal.found && (JSON.parse(proposal.found) as Found).change.problem
    return `A ✅ can’t merge it. ${problem || readAndMerge(mergePage && proposal.found && `${mergePage}${proposal.number}`)}\n${linkTo(proposal.number)}`
  }
  if (reported?.endsWith(GAVE_UP)) return 'It can’t go in as it is, and sessions couldn’t put that right. Write “@Claude …” here with what to do.'
  return 'Its result isn’t there yet. I’ll post a message that asks for a ✅ when it’s ready.'
}

/** Someone put a ✅ on `target`. It counts only on a result that asked for one, and for that commit.
 *  Whoever may approve gets an answer, whatever comes of it. */
export const approve = async (desk: Desk, reaction: MatrixEvent, target: string): Promise<void> => {
  const {settings, matrix, proposals} = desk
  const message = await matrix.event(target)
  if (message?.sender !== settings.claude) return
  // Of a deleted message its server may still show the last edit.
  const result = fields(message.original[RESULT] && message.content[RESULT]) as Partial<Result>
  const known = result.pull === undefined ? null : await proposals.byNumber(result.pull)
  const isAsking = result.early ? known?.offer_id === target && known.ended_because === null : result.outcome === 'passed'
  const isResult = isAsking && result.pull !== undefined && result.sha !== undefined
  const reply = async (text: string, occasion = 'approval'): Promise<void> => void await say(desk, threadOf(message), `${occasion}-${reaction.id}`, text, [reaction.sender])
  if (!mayApprove(settings.people.get(reaction.sender))) return isResult && known?.state !== 'merged' ? reply('Thanks! Yours can’t merge it, though: my message says whose ✅ does.') : undefined
  if (!isResult || known?.state === 'merged' || known?.state === 'closed') {
    const instead = await whatInstead(desk, message, reaction.sentAt)
    return instead === null ? undefined : reply(instead)
  }

  // At once, because the rest takes a while.
  await matrix.react(`claude-approving-${reaction.id}`, target, '👀').catch(() => {})
  try {
    await mergeIfApproved(desk, reaction, message, result as Result, reply)
  } catch (error) {
    // The homeserver pushes it again, and at last `pushed` says that it didn't work.
    await reply('I’ve seen your ✅, but something I need isn’t ready. I’ll keep trying for five minutes.', 'approval-later').catch(() => {})
    throw error
  }
}

/** Why something can't be merged that somebody approved. */
type Obstacle = 'replaced' | 'over' | 'changed' | 'elsewhere' | 'running' | 'not passed' | 'conflict' | 'different' | 'reworded'

/** Looks up whether merging still does exactly what was approved. Whether that approval is enough for it, the caller has to see.
 *  `mayRun`: the checks may still run. */
const seeIfSame = async (desk: Desk, approved: Approved, mayRun = false): Promise<{found: Case | null; obstacle: Obstacle} | {found: Case; obstacle: null; pull: Pull; changes: Changes}> => {
  const {github, runs, proposals} = desk
  const known = await proposals.byNumber(approved.pull)
  if (known?.run_id && ((await runs.byId(known.run_id))?.pull_number ?? 0) > approved.pull) return {found: null, obstacle: 'replaced'}
  const pull = await github.pull(approved.pull)
  if (!pull) throw new Error('GitHub no longer shows the pull request')
  if (pull.state !== 'open') return {found: null, obstacle: 'over'}
  const found = await find(desk, pull)
  if (!found) return {found, obstacle: 'replaced'}
  if (pull.sha !== approved.sha) return {found, obstacle: 'changed'}
  if (!pull.isOurs) return {found, obstacle: 'elsewhere'}
  const checks = await github.checks(pull)
  const isRunning = onlyWaitsForChecks(pull, checks)
  if (isRunning ? !mayRun : outcomeOf(pull, checks) !== 'passed') return {found, obstacle: isRunning ? 'running' : 'not passed'}
  const changes = await github.changes(pull)
  if (changes === 'conflict') return {found, obstacle: 'conflict'}
  if (changes.fingerprint !== approved.changes) return {found, obstacle: 'different'}
  if (approved.words !== await sha256(wordsOf(pull))) return {found, obstacle: 'reworded'}
  return {found, obstacle: null, pull, changes}
}

const REPLACED = 'I didn’t merge that one, because there’s a newer pull request for this.'
const CHANGED = 'I didn’t merge it, because it has changed since that message. I’ll post the new result when its checks are done. Please look at that one.'
const REFUSED = 'GitHub refused to merge it. Either the pull request says why, or my app isn’t allowed into the main branch.'
const RUNNING = 'I can’t merge it now, because its checks are running again. Please try once more when they’ve passed.'
const NOT_PASSED = 'I can’t merge it now: its checks haven’t passed, or it doesn’t fit with other changes made since.'

const mergeIfApproved = async (desk: Desk, {id, sender: who, sentAt: at}: MatrixEvent, message: MatrixEvent, result: Result, reply: (text: string) => Promise<void>): Promise<void> => {
  const lookAgain = async (why: string) => {
    await reply(`I didn’t merge it, because ${why}. Please look at the new result.`)
    return lookAt(desk, result.pull)
  }
  const seen = await seeIfSame(desk, result, result.early)
  switch (seen.obstacle) {
    case 'over': return lookAt(desk, result.pull)
    case 'replaced': return reply(REPLACED)
    case 'changed': return reply(CHANGED)
    case 'elsewhere': return reply('I didn’t merge it, because the pull request no longer goes where it should. Please look at it on GitHub.')
    case 'running': return reply(RUNNING)
    case 'not passed':
      await reply(`${NOT_PASSED} ${seen.found?.run && seen.found.run.stop_at !== null ? 'Its session was told to stop. To go on, write “@Claude …” here.' : 'I’ll post the new result when that has changed.'}`)
      // The reply is what the ✅ was about. A failure here must not have the homeserver push it again.
      return look(desk, result.pull).catch(error => console.error('Couldn’t have it repaired', error))
    case 'conflict': return lookAgain('it doesn’t fit with other changes made since')
    case 'different': return lookAgain('the main branch has changed in a way that makes this change something else than that message says')
    case 'reworded': return lookAgain('its title or description has changed since that message')
  }
  const {found, pull, changes} = seen
  // The rules for this may be stricter than when the message was written.
  if (!approverOf(changes)) return lookAgain('a ✅ can no longer merge what it changes')
  if (!mayMerge(desk.settings.people.get(who), changes)) return reply('Thanks! Only the owner’s ✅ merges it, though, because it changes the checks themselves.')
  const tick = {id, message_id: message.id, person: who, at}
  if (result.early) {
    if (!await desk.proposals.keepApproval({...tick, pull: pull.number, about: keyOf(result)})) return lookAgain('that message no longer counts')
    // Says that there's a ✅, or merges it if they have passed by now: whoever noticed that may not have seen
    // this one yet. It's kept, so a failure here must not have the homeserver push it again.
    return look(desk, pull.number).catch(error => console.error('Couldn’t look right after an early ✅', error))
  }
  if (found.run) {
    const verdict = await judge(desk, found.run.thread_id, [tick], changes)
    if (verdict === null) return // it was taken back a moment ago
    if (verdict === 'objected') return reply('I didn’t merge it, because something was written here after that ✅. If it should go in all the same, take the ✅ back and put it there again.')
  }
  // Where it was approved is where to say what becomes of it, also if we couldn't note that we posted it.
  if (!found.run) found.proposal = {...found.proposal, message_id: await desk.proposals.movedTo(pull.number, message.id)}
  const kept = await merge(desk, found, pull)
  if (kept) return reply(kept === 'changed' ? CHANGED : REFUSED)
}

const ON_THE_PAGE: Record<Obstacle, string> = {
  replaced: REPLACED, over: 'It was merged or closed already.', running: RUNNING, 'not passed': NOT_PASSED,
  changed: 'It has changed since you opened this page, so I didn’t merge it. Please read it again when its checks are done.',
  elsewhere: 'It no longer goes into the main branch, so I didn’t merge it.', conflict: 'It doesn’t fit with other changes made since, so I didn’t merge it.',
  different: 'The main branch has changed, and merging this would now do something else than you read, so I didn’t merge it. Please read it again.',
  reworded: 'Its title or description has changed since you opened this page, so I didn’t merge it. Please read it again.',
}

/** Merges what the owner signed with a passkey on `device`, or says why not. Everything is looked up anew, as for a ✅. */
export const mergeSigned = async (desk: Desk, approved: Approved, device: string): Promise<string | null> => {
  const seen = await seeIfSame(desk, approved)
  if (seen.obstacle) {
    // So that the page shows how it is now.
    await look(desk, approved.pull).catch(error => console.error('Couldn’t look again', error))
    return ON_THE_PAGE[seen.obstacle]
  }
  const problem = whyNoButton(seen.changes)
  if (problem) return problem
  const kept = await merge(desk, seen.found, seen.pull, device)
  return kept && (kept === 'changed' ? ON_THE_PAGE.changed : REFUSED)
}

/** Says when a merged change is live, or once that it isn't though it should be. */
export const seeIfLive = async (desk: Desk, number: number): Promise<void> => {
  const {github, runs, proposals, now} = desk
  const proposal = await proposals.byNumber(number)
  if (!proposal?.merged_sha || proposal.merged_at === null || proposal.live_at !== null) return
  const found = {proposal, run: proposal.run_id === null ? null : await runs.byId(proposal.run_id)}
  const sha = proposal.merged_sha
  const [live, deploy] = [await desk.liveVersion(), await github.unfinishedDeploy()]
  // It's there before its deploy is over, which still looks whether nothing is missing.
  if (deploy && !deploy.failed && deploy.sha === live) return
  const failure = deploy?.failed && await github.contains(deploy.sha, sha) ? deploy.url : null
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
    : 'I don’t know whether a pull request came out of this, because I can’t read GitHub. ')
    + (run.session_url ? `The session may have a question, or an answer: ${run.session_url}` : 'It probably never started. Please ask again.'))
  await desk.runs.update(run, {overdue_at: desk.now})
}

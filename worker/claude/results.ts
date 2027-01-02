// From a pull request to a message that asks the owner, and from their signature to the merge. It may
// have come from a request in the chat, and then everything about it is said in the request's thread.
// If not, it gets a message of its own in the room.
//
// Every step looks up what's true on GitHub and says what hasn't been said yet, so a webhook that
// comes twice does no harm, and one that never comes is made up for by the hourly check.
import type {Approved, By, Order} from '../../merge/door'
import {isThere, mention, quotedBy, say, showAround, showInstead, tellAsker, threadOf, type Desk} from './desk'
import {approvalOf, askedIn, askedOf, end, hasObjection, isUnsettled, keyOf, onlyWaitsForChecks, showOffer, whyOver, type State} from './early'
import type {Changes, Checks, Merge, Pull} from './github'
import {foundIn, foundOf, isFoundOf, type Found} from './found'
import {sha256} from './hash'
import {Refusal, type Fields, type MatrixEvent} from './matrix'
import {isMerged, UNSHOWN, type Proposal} from './proposals'
import {LIVE, mark, MERGED} from './marks'
import {lostApproval, readyIn, sayOwed, threadAbout, whoWaits, withOwed} from './owed'
import {repair, type Remark} from './repair'
import {FOUND, isBeingFixed, passOnFindings, reviewed, type Reviewed} from './review'
import {around, brief, describe, linkTo, notReady, readAndMerge, whatIsMissing, wordsOf, type Outcome} from './report'
import type {Run} from './runs'
import {showScreenshots} from './screenshots'
import {REPOSITORY} from './settings'
import {isListening} from './talk'
import {sensitiveParts, whyNoButton, workflowsIn} from './touched'
import {inWords, quotedIn, withoutQuotes} from './words'

const MINUTE = 60 * 1000
const HOUR = 60 * MINUTE
const PATIENCE = 3 * HOUR
const LATE_REVIEW = 4 * MINUTE
/** How many pull requests the hourly check looks at. Each takes about ten requests to others, and
 *  Cloudflare's free plan allows 50 each time. */
const LOOKS = 3
/** Said once that a request's pull request can't go in, after sessions have tried. */
const GAVE_UP = 'gave-up'
/** Finishes "because …". */
const NOT_ALLOWED = 'GitHub doesn’t let my app change workflows'
const CLOSED = 'The pull request was closed without merging, so this won’t go in.'

/** Goes along in a message: what exactly it describes. Nothing is merged by it. */
interface Result extends Approved {
  outcome: Outcome
}
export const RESULT = 'dev.achat.result'

/** A pull request that we follow, and the request it came from, if it did. */
interface Case {
  proposal: Proposal
  run: Run | null
  review?: Reviewed
}
/** Says something about a pull request, where it belongs. One that never got a message isn't talked about. */
const tell = async (desk: Desk, {proposal, run}: Case, occasion: string, body: string, alsoNotify: string[] = [], more?: Fields): Promise<void> => {
  if (run) await tellAsker(desk, run, occasion, body, alsoNotify, more)
  else if (proposal.message_id) await say(desk, proposal.message_id, `pull-${occasion}`, body, [...new Set([desk.settings.owner, ...alsoNotify])], more)
}

/** The message that shows how far a pull request is, if there's any: the first one of its thread. If that's about another
 *  pull request, it's the request itself. */
const shownOn = async ({proposals}: Desk, {proposal, run}: Case): Promise<string | null> =>
  !run ? proposal.message_id : await proposals.byMessage(run.thread_id) ? run.event_id : run.thread_id

const OTHERS_ABOUT = 'another request with somebody else’s words or a link is about, and its session can reach this one’s branch'

/** Whether a session that has somebody else's words could have written to this one's branch. What a review found counts
 *  only where something could merge by itself: that's often about, and would be named as a reason everywhere. */
const isOthersAbout = ({settings, runs, now}: Desk, run: Run | null) => runs.othersWordsAbout(run?.id ?? null, now, settings.ownerSkipsApproval)

/** Where the owner can merge it with a passkey, or null. */
const buttonFor = ({mergePage}: Desk, number: number, changes: Changes | null): string | null => (mergePage && changes && !whyNoButton(changes) ? `${mergePage}${number}` : null)

const requestOf = ({branch}: Pull) => /^claude\/ask-([0-9a-f]{12})$/.exec(branch)?.[1]

/** Why a change that passed its checks waits for the owner. If there's nothing here, it merges by itself. */
const reasonsToWait = async (desk: Desk, {proposal, run: old, review}: Case, pull: Pull, changes: Changes): Promise<string[]> => {
  const {settings, runs} = desk
  const parts = sensitiveParts(changes)
  const run = old && (await runs.byId(old.id))! // as it is now: something may have been written meanwhile
  return [
    ...(!run ? ['it didn’t start with a request here'] : run.asker !== settings.owner ? ['somebody else than the owner asked for it'] : !settings.ownerSkipsApproval ? ['for now every change does']
      : run.stop_at === null && await runs.hasNews(run, Date.parse(pull.createdAt)) ? ['something was written in this thread since, or hasn’t reached its session, so it may not be in here'] : []),
    ...(run && run.stop_at !== null ? ['its session was told to stop'] : []),
    ...(proposal.look_because ? [proposal.look_because] : []),
    ...(run?.look_because ? [run.look_because] : proposal.look_because !== OTHERS_ABOUT && await isOthersAbout(desk, run) ? [OTHERS_ABOUT] : []),
    ...(review?.reasons ?? []),
    ...(parts.length ? [`it changes ${parts.join('; ')}`] : []),
  ]
}

const outcomeOf = ({conflicts, draft}: Pull, {state}: Checks): State =>
  conflicts ? 'conflict' : draft || state === 'running' ? null : state

const OVER = '-over'
/** What that message last asked about, with `OVER` if it has taken that back. */
const lastShown = ({reported}: Proposal): string => reported?.split(UNSHOWN)[0] ?? ''
const isUnshown = ({reported}: Proposal) => !!reported?.includes(UNSHOWN)

/** The message about a pull request, unless it asks while the checks may still run (early.ts). */
const aboutIt = ({message_id: message, result_id: result}: Proposal) => message ?? result

/** Changes that message, and notes `reported`. Of several looks at once only the last to begin counts. Meanwhile
 *  it's noted that something is missing, so that the next look does it again if this one is cut off.
 *  `note`: says what somebody has to hear of, because an edit notifies nobody. */
const change = async (desk: Desk, proposal: Proposal, id: string, reported: string | null, edit: () => Promise<unknown>, note?: (occasion: string) => Promise<unknown>): Promise<void> => {
  const {proposals, now} = desk
  const {number, announced_at: before} = proposal
  const mine = {...proposal, reported: `${lastShown(proposal)}${UNSHOWN}${now}`}
  if (!await proposals.moveReported(proposal, mine.reported, before)) throw new Error('Another look was faster')
  await edit()
  const isMine = await proposals.moveReported(mine, mine.reported, before)
  // `before` is in there, because the same result can be right again after another. So it has to differ each time.
  if (isMine) await note?.(`look-${before}-${reported}`)
  if (isMine && await proposals.moveReported(mine, reported, Math.max(now, (before ?? 0) + 1))) return
  // Our edit may have come after the other look's, so what it says has to be said again.
  const pull = await desk.github.pull(number)
  if (pull && pull.state !== 'open') await showAround(desk, id, `${number}-after`, brief(pull, pull.state === 'merged' ? itsMerged(await proposals.signerOf(number, pull.sha)) : CLOSED))
  else await proposals.unshow(number, now)
  throw new Error('Another look was faster')
}

/** Has that message say that there's nothing to approve. */
const withdraw = async (desk: Desk, proposal: Proposal, instead: string, reported: string | null = null): Promise<void> => {
  const {number} = proposal
  const id = aboutIt(proposal)
  if (id) await change(desk, proposal, id, reported, () => showAround(desk, id, String(number), instead))
}

/** What the message about a pull request says then. `device`: with whose passkey the owner approved that. No other message says it. */
const itsMerged = (device: string | null, words = 'It’s merged.') => (device === null ? words : `${words} The owner approved it with their passkey on ${device}.`)

/** What the message that asked says at its end was about the time before. The rest stays, to read later what
 *  was merged, if it was that. If not, only the title of what was. */
const sayMerged = async (desk: Desk, run: Run, {number, reported}: Proposal, id: string, pull: Pull, device: string | null, again = ''): Promise<void> => {
  const isWhatItSaid = reported?.startsWith(`${pull.sha}-`) && reported.includes(`-${await sha256(wordsOf(pull))}`)
  const words = isWhatItSaid && String((await desk.matrix.event(id))?.content.body)
  const body = !isWhatItSaid ? brief(pull, itsMerged(device))
    : words && words.startsWith('The pull request is ready') ? [...words.split('\n\n').slice(0, -1), itsMerged(device)].join('\n\n') : around(number, await quotedBy(desk, id), itsMerged(device))
  await showInstead(desk, id, `${run.id}-${number}-merged-${device}${again}`, body)
}

/** Changes the message that asks. */
const changeOffer = async (desk: Desk, run: Run, proposal: Proposal, body: string, reported: string, more: Fields): Promise<Proposal> => {
  const changed = await showOffer(desk, run, proposal, body, reported, more)
  if (changed) return changed
  const pull = await desk.github.pull(proposal.number)
  if (pull?.state === 'merged' && pull.isOurs) await sayMerged(desk, run, {...proposal, reported}, proposal.offer_id!, pull, await desk.proposals.signerOf(pull.number, pull.sha), `-after-${desk.now}`)
  await desk.proposals.unshow(proposal.number, desk.now)
  throw new Error('Another look was faster')
}

/** Slower looks can write over the only line that names the device, in many orders, and putting that right can fail. So it's
 *  looked at once more when the change is live: by then they're through. */
const keepDevice = async (desk: Desk, {proposal, run}: Case): Promise<void> => {
  const {number, seen_sha: sha, message_id: message, result_id: result} = proposal
  const id = run ? result : message
  const device = id && sha && await desk.proposals.signerOf(number, sha)
  const said = device && await desk.matrix.event(id)
  if (!said || !said.original.body || withoutQuotes(String(said.content.body)).includes(itsMerged(device, 'merged.'))) return
  const pull = (await desk.github.pull(number))!
  await (run ? sayMerged(desk, run, proposal, id, pull, device, `-live-${desk.now}`) : showAround(desk, id, `${number}-live`, brief(pull, itsMerged(device))))
}

const finish = async (desk: Desk, found: Case, pull: Pull, device: string | null): Promise<void> => {
  const {proposal, run} = found
  const state = pull.state === 'merged' && pull.isOurs ? 'merged' : 'closed' // not if it was merged into some other branch
  if (proposal.state === state) return
  // Before anything can fail, because it may be open again by the next time.
  if (run && proposal.offer_id && state === 'closed') found.proposal = await end(desk, run, proposal, 'the pull request was closed', true)
  // Asked now, because it was noted before GitHub merged it, but maybe after `proposal` was read.
  const signed = state === 'merged' ? device ?? await desk.proposals.signerOf(pull.number, pull.sha) : null
  // It has to be there to look up, whatever was said before: somebody else may have had the owner's device.
  if (signed && !run && !proposal.message_id) proposal.message_id = await desk.proposals.movedTo(pull.number,
    await desk.matrix.send(`claude-signed-${pull.number}`, {msgtype: 'm.text', body: linkTo(pull.number), 'm.mentions': {}}))
  // First, because from then on what was asked no longer counts, also if we don't get to hear that it was said.
  if (state === 'closed' && run) {
    if (isAsking(found.proposal) || isUnshown(found.proposal)) {
      await withdraw(desk, found.proposal, brief(pull, CLOSED))
      found.proposal = (await desk.proposals.byNumber(pull.number))!
    }
    found.proposal = await desk.proposals.update(found.proposal, {reported: null})
    await tell(desk, found, `${pull.number}-${proposal.announced_at}-closed`, CLOSED, whoWaits(desk, found.proposal))
  } else if (state === 'closed') {
    if (proposal.owed_at !== null) await tell(desk, found, `${pull.number}-${proposal.owed_at}-closed`, CLOSED)
    await withdraw(desk, proposal, brief(pull, CLOSED))
  }
  if (run) await desk.runs.update(run, {}) // notes that something happened with it
  const sayIt = () => tell(desk, found, `${pull.number}-merged`, itsMerged(signed), signed ? [desk.settings.owner] : [])
  if (state === 'merged') {
    const id = run ? proposal.offer_id ?? proposal.result_id : proposal.message_id
    const say = async () => signed && !(id && (await desk.matrix.event(id))?.original.body) ? sayIt()
      : id && (run ? sayMerged(desk, run, proposal, id, pull, signed) : showAround(desk, id, `${pull.number}-merged`, brief(pull, itsMerged(signed))))
    await desk.proposals.noteMerged(pull.number) // first, or a slower look could write over what it says then
    await say().catch(async error => {
      // So that it's done again, because nothing else here says which device it was.
      if (signed && !(error instanceof Refusal)) throw error
      console.error('Couldn’t say in the message that it’s merged', error)
      if (signed) await sayIt()
    })
  }
  const isWhatWasFound = isFoundOf(found.proposal, pull, await sha256(wordsOf(pull)))
  // Another look may have asked anew since `proposal` was read. That one is still to be changed, by `keepDevice`.
  const last = run && state === 'merged' && (await desk.proposals.byNumber(pull.number))!
  // If nobody heard of it here, nobody waits to hear that it's live.
  await desk.proposals.update(found.proposal, {state, ...(!isWhatWasFound && {found: null}), ...(state === 'merged' && (run || proposal.message_id) && {merged_sha: pull.mergeCommit, merged_at: desk.now, seen_sha: pull.sha}), ...(run && {offer_id: null, ended_because: null, ...(last && {result_id: last.offer_id ?? last.result_id})})})
  if (run) await desk.proposals.forgetSignature(pull.number)
  if (state === 'merged' && found.proposal.owed_at !== null) await desk.proposals.settle(pull.number, found.proposal.owed_at)
  // Only once it's noted when it was merged, or an earlier change that goes live just now takes this back.
  const shown = state === 'merged' && await shownOn(desk, found)
  if (!shown) return
  try {
    if (!await mark(desk, shown, pull.number, MERGED)) await sayIt()
  } catch (error) {
    console.error('Couldn’t show that it’s merged', error)
  }
}

/** Merges it, or returns what kept it from that. `found` and `pull` are as they were just looked up.
 *  `device`: whose signature approved it. Null if nobody had to, by `reasonsToWait`. `counts`: whether that
 *  still holds, asked last. Every caller has to say. */
const merge = async (desk: Desk, found: Case, pull: Pull, changes: Changes, device: string | null, counts: () => Promise<boolean>): Promise<Exclude<Merge, 'merged'> | null> => {
  // Its description can change while we look at what merging does.
  const latest = await desk.github.pull(pull.number)
  if (!latest || latest.state === 'closed') return 'refused'
  // Somebody else, or we a moment ago, have merged it.
  if (latest.state === 'merged') {
    await finish(desk, found, latest, null)
    return null
  }
  if (latest.draft || !latest.isOurs || latest.sha !== pull.sha || wordsOf(latest) !== wordsOf(pull) || !await counts()) return 'changed'
  // Before merging: GitHub's webhook may be faster than the rest of this, and then `finish` there has to say it.
  if (device !== null) await desk.proposals.sign(pull.number, pull.sha, device)
  const isApproved = device !== null
  const touches = workflowsIn(changes.files).length > 0
  const tryIt = (mayChangeWorkflows: boolean) => desk.github.merge(pull, {isApproved, mayChangeWorkflows, asOne: changes.asOne, counts: () => counts().catch(async error => {
    // Nothing was merged with the note above, and whoever looks next begins anew.
    if (device !== null) await desk.proposals.unsign(pull.number, pull.sha, device)
    throw error
  })})
  let outcome = await tryIt(touches)
  // GitHub also takes it for a change to a workflow if only the main branch has changed one since the branch began. We
  // know that merging changes none, as long as the main branch is still the one that we looked at.
  if (outcome === 'not allowed' && isApproved && !touches) outcome = await tryIt(true)
  // Again, because another signature for the same commit can have replaced the note, or taken it back. If the rest
  // fails, whoever looks next has to know.
  if (outcome === 'merged' && device !== null) await desk.proposals.signMerged(pull.number, pull.sha, device)
  // Asked again, because GitHub also refuses what somebody else, or we a moment ago, have merged.
  const after = await desk.github.pull(pull.number)
  if (after?.state === 'merged') await finish(desk, found, after, outcome === 'merged' ? device : null)
  else if (outcome !== 'merged') {
    if (device !== null) await desk.proposals.unsign(pull.number, pull.sha, device)
    return outcome
  }
  return null
}

/** The message about a request's pull request, to ask anew in without a sound. Null if there's none, or if the thread was told
 *  that it can't go in: that has to be put right in a new one. */
const toAskAgain = async (desk: Desk, {result_id: id, reported}: Proposal): Promise<string | null> =>
  (!reported?.endsWith(GAVE_UP) && await isThere(desk, id) ? id : null)

/** Asks the owner about a request's pull request while its checks still run, and says when they have approved
 *  it, on `device`. All in one message, which goes on to say that they passed. */
const askEarly = async (desk: Desk, found: Case & {run: Run}, pull: Pull, changes: Changes, now: Approved, device: string | null): Promise<void> => {
  const {proposal, run} = found
  const outcome = device === null ? 'running' : 'approved'
  const reported = askedOf(now, outcome)
  const button = buttonFor(desk, pull.number, changes)
  if (proposal.reported === reported || !button) return
  if (proposal.reported === askedOf(now, 'passed') && device === null) return // they run again after they passed
  const reasons = await reasonsToWait(desk, found, pull, changes)
  if (!reasons.length) return
  const body = describe(pull, run, changes, outcome, reasons, {button, device})
  const result = {[RESULT]: {...now, outcome} satisfies Result}
  if (proposal.offer_id) {
    found.proposal = await changeOffer(desk, run, proposal, body, reported, result)
    return
  }
  if (await isUnsettled(desk, run, proposal)) return
  await showScreenshots(desk, run).catch(error => console.error('Couldn’t show the screenshots', error))
  const shown = await toAskAgain(desk, proposal)
  if (shown) {
    // It asks from here on, though it may not say so yet: `changeOffer` does that, or the next look if this one is cut off.
    const begun = `${reported}${UNSHOWN}${desk.now}`
    if (!await desk.proposals.beginOffer(proposal, shown, begun, desk.now)) throw new Error('Another look was faster')
    found.proposal = (await desk.proposals.byNumber(pull.number))!
    if (found.proposal.offer_id !== shown || found.proposal.reported !== begun) throw new Error('Another look was faster')
    found.proposal = await changeOffer(desk, run, found.proposal, body, reported, result)
    return
  }
  // With when we last asked, because the same words can be right again after a message that no longer counts.
  const id = await tellAsker(desk, run, `${pull.number}-${proposal.announced_at}-${reported}`, describe(pull, run, changes, outcome, withOwed(proposal, reasons, now), {button, device}), [desk.settings.owner], result)
  if (await desk.proposals.beginOffer(proposal, id, reported, desk.now)) {
    if (proposal.owed_at !== null) await desk.proposals.settle(pull.number, proposal.owed_at)
    found.proposal = (await desk.proposals.byNumber(pull.number))!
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
    // A session may have started on something else a moment ago.
    if (desk.now - ((await desk.proposals.repairs(number)).at(-1)?.at ?? 0) < PATIENCE) return
    await tell(desk, found, `${number}-overdue`, `Something may be stuck: after three hours, ${draft ? 'the pull request is still a draft' : 'the checks still have no result'}. ${[lostApproval(found.proposal), linkTo(number)].filter(Boolean).join(' ')}`, whoWaits(desk, found.proposal))
    await desk.proposals.update(found.proposal, {overdue_at: desk.now})
    await desk.proposals.noteWaiting(number, desk.now)
  }
}

const isAsking = ({reported}: Proposal) => !!reported?.endsWith('-passed')

/** The message about it asks for nothing any more if it has changed since. */
const seeIfOutdated = async (desk: Desk, proposal: Proposal, pull: Pull): Promise<void> => {
  const why = !pull.isOurs ? 'no longer goes into the main branch' : pull.draft ? 'is a draft again' : proposal.reported?.startsWith(`${pull.sha}-`) ? null : 'has changed'
  if (why && (isAsking(proposal) || isUnshown(proposal)))
    await withdraw(desk, proposal, brief(pull, notReady(`the pull request ${why}`)), `${lastShown(proposal).replace(OVER, '')}${OVER}`)
}

/** Has the message about it say anew how it is. An edit notifies nobody, and nobody has to hear of it, unless somebody has
 *  to do something before it can be approved. */
const sayAgain = async (desk: Desk, {proposal, run}: Case, id: string, pull: Pull, changes: Changes | null, body: string, reported: string, result: Result): Promise<void> => {
  const missing = whatIsMissing(pull, run, changes)
  const note = async (occasion: string) => missing && say(desk, await threadAbout(desk, proposal), `pull-${pull.number}-${occasion}`, `The pull request can’t be approved any more. ${missing}\n${linkTo(pull.number)}`, [desk.settings.owner])
  await change(desk, proposal, id, reported, () => showInstead(desk, id, `pull-${pull.number}-again-${desk.now}`, body, {[RESULT]: result}), note)
}

/** Says the result of a pull request without a request: in the message about it, if there is one. */
const post = async (desk: Desk, proposal: Proposal, pull: Pull, changes: Changes | null, body: string, reported: string, result: Result, newBody: string): Promise<void> => {
  const {message_id: id, number} = proposal
  const {owner} = desk.settings
  // Whoever made it deals with those. We can't reach them, and nobody here has to know.
  if (result.outcome !== 'passed') return withdraw(desk, proposal, body, reported)
  if (id && await isThere(desk, id)) return sayAgain(desk, {proposal, run: null}, id, pull, changes, body, reported, result)
  // There's none, or it was deleted.
  const sent = await desk.matrix.send(`claude-pull-${number}-${reported}-${id ?? ''}`, {msgtype: 'm.text', ...inWords(newBody), 'm.mentions': {user_ids: [owner]}, [RESULT]: result})
  if (await desk.proposals.beginMessage(proposal, sent, reported)) {
    if (proposal.owed_at !== null && !whatIsMissing(pull, null, changes)) await desk.proposals.settle(number, proposal.owed_at)
    return
  }
  await showAround(desk, sent, `${number}-overtaken`, brief(pull, 'This doesn’t count, because something else happened with it meanwhile.'))
  throw new Error('Another look was faster')
}

/** Says a request's result in its thread, and merges it if it needn't wait for the owner. */
const answer = async (desk: Desk, found: Case & {run: Run}, pull: Pull, changes: Changes | null, reasons: string[], newBody: string, body: string, reported: string, result: Result, isLastTry: boolean, description: string): Promise<void> => {
  const {number} = pull
  const mergesItself = result.outcome === 'passed' && !reasons.length
  if (found.proposal.offer_id && !mergesItself) {
    await changeOffer(desk, found.run, found.proposal, body, reported, {[RESULT]: result})
    return void await desk.proposals.update(found.proposal, {announced_at: desk.now})
  }
  if (found.proposal.offer_id) found.proposal = await end(desk, found.run, found.proposal, 'it needs no approval any more')
  await showScreenshots(desk, found.run).catch(error => console.error('Couldn’t show the screenshots', error))
  const {owner} = desk.settings
  const {owed_at: owedAt} = found.proposal
  const shown = mergesItself ? null : await toAskAgain(desk, found.proposal)
  if (shown) return sayAgain(desk, found, shown, pull, changes, body, reported, result)
  // With when we last said something, because the same can be true again after something else was.
  const occasion = `${number}-${found.proposal.announced_at}-${reported}`
  const id = await tellAsker(desk, found.run, occasion, newBody, result.outcome === 'passed' && reasons.length ? [owner] : [], {[RESULT]: result})
  if (owedAt !== null && !mergesItself && !whatIsMissing(pull, found.run, changes)) await desk.proposals.settle(number, owedAt)
  const late = mergesItself ? await reasonsToWait(desk, found, pull, changes!) : []
  if (late.length)
    await tell(desk, found, `${occasion}-late`, `I haven’t merged it after all, because ${late.join(', and because ')}. ${readAndMerge(buttonFor(desk, number, changes))}`, [owner])
  else if (mergesItself && pull.isOurs && await merge(desk, found, pull, changes!, null, async () => await desk.github.mainCommit() === changes!.main && !await isBeingFixed(desk, found.run, number, {sha: pull.sha, description}))) {
    // Usually because something else was merged at the same moment, so everything has to be looked at anew.
    if (!isLastTry) return lookAt(desk, number, {isLastTry: true})
    await tell(desk, found, `${occasion}-refused`, `GitHub didn’t let me merge it. To have me try again: ${readAndMerge(buttonFor(desk, number, changes))}`, [owner])
  }
  // Last, so that being cut off before the merge doesn't leave it lying there.
  await desk.proposals.update(found.proposal, {reported, announced_at: desk.now, result_id: id})
}

/** Has the message about it say why it asks for nothing now, so that it asks anew when it's ready again. */
const takeBack = async (desk: Desk, proposal: Proposal, pull: Pull, why: string): Promise<Proposal> => {
  await withdraw(desk, proposal, brief(pull, notReady(why)))
  return desk.proposals.update((await desk.proposals.byNumber(proposal.number))!, {reported: null})
}

/** In the message about it, or else in a notice in the thread. */
const remarkOn = (desk: Desk, run: Run, pull: Pull): Remark => async (occasion, words) => {
  const proposal = (await desk.proposals.byNumber(pull.number))!
  const shown = aboutIt(proposal)
  if (!shown || !await isThere(desk, shown)) return mention(desk, run, occasion, words)
  await change(desk, proposal, shown, proposal.reported, () => showAround(desk, shown, occasion, brief(pull, notReady(words)))).catch(error => console.error('Couldn’t say something in passing', error))
}

/** Has a request's session put right what keeps its pull request from going in, or says once that it couldn't. */
const haveRepaired = async (desk: Desk, found: Case & {run: Run}, pull: Pull, state: 'failed' | 'conflict', checks: string): Promise<void> => {
  const {proposals} = desk
  const {run} = found
  if (found.proposal.reported?.endsWith(GAVE_UP)) return
  if (isAsking(found.proposal) || isUnshown(found.proposal)) found.proposal = await takeBack(desk, found.proposal, pull, state === 'failed' ? 'its checks failed' : 'it doesn’t fit with other changes made since')
  const why = await repair(desk, run, found.proposal, pull, state, checks, remarkOn(desk, run, pull))
  if (!why) return
  const [occasion, body] = [`${pull.number}-${found.proposal.announced_at}-${pull.sha}-${GAVE_UP}`, describe(pull, run, null, state, [], {next: [lostApproval(found.proposal), why].filter(Boolean).join(' ')})]
  const shown = aboutIt(found.proposal)
  if (shown) await showAround(desk, shown, occasion, body)
  if ((await desk.runs.byId(run.id))!.stop_at === null) {
    await tell(desk, found, occasion, body, whoWaits(desk, found.proposal))
    await proposals.noteWaiting(pull.number, desk.now)
  } else await mention(desk, run, occasion, body)
  await proposals.update(found.proposal, {reported: `${pull.sha}-${GAVE_UP}`, announced_at: desk.now})
}

/** Does what's next about a pull request: says that it's there, what it changes, and merges what
 *  needn't wait for the owner. Safe to repeat. */
export const lookAt = async (desk: Desk, number: number, {isLastTry = false} = {}): Promise<void> => {
  const {github, proposals} = desk
  const pull = await github.pull(number)
  const found = pull && await find(desk, pull)
  if (!found || found.proposal.state === 'merged') return
  const {run} = found
  found.proposal = await proposals.update(found.proposal, {looked_at: desk.now, is_draft: pull.draft ? 1 : 0, ...(found.proposal.seen_sha !== pull.sha && {seen_sha: pull.sha, seen_at: desk.now, overdue_at: null})})
  if (run) for (const old of await proposals.replaced(run.id, number)) {
    if (old.offer_id) await end(desk, run, old, 'there’s a newer pull request for this', true)
    await proposals.passOn(old.number, number)
    found.proposal = {...found.proposal, ...await proposals.byNumber(number)}
  }
  if (pull.state !== 'open') return finish(desk, found, pull, null)
  // Somebody closed it, so somebody should look.
  if (found.proposal.state === 'closed') found.proposal = await proposals.update(found.proposal, {state: 'open', reported: null, look_because: found.proposal.look_because ?? 'it was closed before', ...(run && {result_id: null})}) // the thread was told that it won't go in

  // Noted for good: a session with somebody else's words can have written to this branch, whatever comes later.
  if (!found.proposal.look_because && await isOthersAbout(desk, run)) found.proposal = await proposals.update(found.proposal, {look_because: OTHERS_ABOUT})

  const description = await sha256(wordsOf(pull))
  // Nobody asks about a draft, so what failed before says nothing about how it is after that.
  if (pull.draft && found.proposal.review_unread_at !== null) found.proposal = await proposals.update(found.proposal, {review_unread_at: null})
  const review = run && pull.isOurs && !pull.draft ? await reviewed(desk, run, found.proposal, pull, description) : undefined
  if (run && review && (review.isAtIt || review.canBeTold)) {
    // Before a session gets them: if we're cut off in between, no approval may be left from before.
    const proposal = (await proposals.byNumber(number))! // another look may have come meanwhile
    if (proposal.state === 'merged') return
    if (proposal.offer_id) await end(desk, run, proposal, FOUND)
    else if (isAsking(proposal) || isUnshown(proposal)) await takeBack(desk, proposal, pull, FOUND)
    // So that it's said again when it's true again. And the page for merging has nothing to approve.
    found.proposal = await proposals.update((await proposals.byNumber(number))!, {found: null})
    if (review.isAtIt || await passOnFindings(desk, run, pull, description, review.fresh, remarkOn(desk, run, pull))) return
  }
  found.review = review
  const words = description + (review?.mark ?? '')
  const checks = await github.checks(pull)
  // About a draft without a request nobody hears anything. And one whose session has left it isn't
  // finished, so nobody else goes on with it by themselves.
  const isAbandoned = pull.draft && !(run && isListening(run, desk.now))
  const soFar = isAbandoned || (!run && !pull.isOurs) ? null : outcomeOf(pull, checks)
  const merged = (soFar === 'passed' && pull.isOurs) || (run && onlyWaitsForChecks(pull, checks)) ? await github.changes(pull) : null
  // It changes nothing, so maybe another look has just merged it, and then it's not as it was above.
  if (merged && merged !== 'conflict' && !merged.count && (await github.pull(number))?.state !== 'open') return lookAt(desk, number, {isLastTry})
  const [state, changes] = merged === 'conflict' ? ['conflict' as const, null] : [soFar, merged]
  // What went wrong with it is dealt with below in any case.
  const seeIfMissing = () => { if (review?.isMissing) throw new Error('GitHub doesn’t say yet what an automatic review found') }
  if (!state || state === 'passed') seeIfMissing()
  const canBeMerged = changes && (!state || state === 'passed') ? JSON.stringify(foundOf(pull, changes, words, found.proposal.seen_at!, !state, review?.reasons ?? [])) : null
  if (found.proposal.found !== canBeMerged) found.proposal = await proposals.noteFound(found.proposal, canBeMerged)
  const now: Approved = {pull: number, sha: pull.sha, changes: changes?.fingerprint ?? '', words}
  if (run) {
    if (found.proposal.offer_id) await proposals.dropRemoved(number, desk.now)
    const proposal = found.proposal = (await proposals.byNumber(number))! // another look may have come meanwhile
    if (isMerged(proposal)) return
    const signature = await approvalOf(proposals, proposal, now)
    const why = proposal.offer_id && (whyOver(proposal, pull, state, changes, now)
      ?? ((await desk.matrix.event(proposal.offer_id))?.original[RESULT] ? null : 'my message was deleted'))
    const isObjected = !why && signature && await hasObjection(desk, run.thread_id, signature.after_id)
    if (why || isObjected) found.proposal = await end(desk, run, proposal, why || 'something was written here since')
    const device = signature && !why && !isObjected ? signature.device : null
    if (device !== null && state === 'passed') {
      // The homeserver answers when it likes. Meanwhile the main branch can have moved, the device can have been
      // removed, and another look can have ended it.
      const counts = async () => {
        if (await github.mainCommit() === changes!.main && await approvalOf(proposals, proposal, now) && await proposals.moveOffer(proposal, proposal.reported)) return true
        throw new Error('Something changed while this one read the room') // so that it's all looked at anew
      }
      const kept = await merge(desk, found, pull, changes!, device, counts)
      if (!kept) return
      // As in `answer`.
      if (!isLastTry) return lookAt(desk, number, {isLastTry: true})
      found.proposal = await end(desk, run, proposal, kept === 'not allowed' ? NOT_ALLOWED : 'GitHub refused')
    }
    if (!state && changes) await askEarly(desk, found as Case & {run: Run}, pull, changes, now, device)
  }
  if (!state) {
    if (!found.proposal.offer_id) await seeIfOutdated(desk, found.proposal, pull)
    if (run) await announce(desk, {...found, proposal: (await proposals.byNumber(number))!}, pull)
    return
  }
  if (!pull.isOurs) return seeIfOutdated(desk, found.proposal, pull)
  if (run && state !== 'passed') {
    await haveRepaired(desk, {...found, run}, pull, state, checks.url)
    return seeIfMissing()
  }
  const result: Result = {...now, outcome: state}
  // The words only matter to somebody who may approve them.
  const reported = state === 'passed' ? askedOf(now, 'passed') : [pull.sha, now.changes, state].join('-')
  // Only now is it certain: a pull request that has just got a conflict looks as if it had passed.
  if (run && found.proposal.fresh_at !== desk.now) found.proposal = await proposals.update(found.proposal, {fresh_at: desk.now})
  // A review that was slower than the checks. GitHub doesn't tell us of it, and another look can take the place of this one.
  const lateReview = async () => {
    const at = (found.proposal.announced_at ?? 0) + LATE_REVIEW
    if (run && state === 'passed' && at > desk.now) await proposals.lookAt(number, at)
  }
  if (found.proposal.reported === reported) return lateReview()
  const reasons = changes ? await reasonsToWait(desk, found, pull, changes) : []
  const button = buttonFor(desk, number, changes)
  const [body, newBody] = [reasons, withOwed(found.proposal, reasons, now)].map(all => describe(pull, run, changes, state, all, {button}))
  if (!run) return post(desk, found.proposal, pull, changes, body, reported, result, newBody)
  await answer(desk, {...found, run}, pull, changes, reasons, reasons.length ? newBody : body, body, reported, result, isLastTry, description)
  found.proposal = (await proposals.byNumber(number))!
  await lateReview()
}

/** Looks, and has it tried again soon if that fails, usually because GitHub is still working something
 *  out. It never tells us anything twice. */
export const look = async (desk: Desk, number: number): Promise<void> => {
  try {
    await lookAt(desk, number)
    await sayOwed(desk, number)
  } catch (error) {
    // Then the message about it can't say it.
    if (error instanceof Refusal) await sayOwed(desk, number).catch(again => console.error('Couldn’t tell the owner of their approval', again))
    await desk.proposals.lookAgain(number, desk.now)
    throw error
  }
  await desk.proposals.looked(number)
}

/** What a ✅ on one of Claude's messages is told: how to have it merged, or why there's nothing to merge. */
const whatInstead = async ({runs, proposals, mergePage}: Desk, message: MatrixEvent): Promise<string> => {
  const thread = threadOf(message)
  // Outside of threads, and in the thread of such a message, what Claude writes about a pull request has its link. What it quotes may have others.
  const isAboutOne = thread === message.id || await proposals.byMessage(thread)
  const [, linked] = isAboutOne ? /\/pull\/(\d+)\b/.exec(withoutQuotes(String(message.content.body))) ?? [] : []
  const number = linked ? Number(linked) : (await runs.inThread(thread)).findLast(run => run.pull_number !== null)?.pull_number
  const proposal = number ? await proposals.byNumber(number) : await proposals.byMessage(thread)
  if (!proposal) return 'There’s nothing to merge here yet. When there is, I’ll say so.'
  if (proposal.state === 'merged') return 'It’s merged already.'
  if (proposal.state === 'closed') return 'Its pull request was closed without merging, so there’s nothing to merge.'
  if (proposal.reported?.endsWith(GAVE_UP)) return 'It can’t go in as it is, and sessions couldn’t put that right. Write “@Claude …” here with what to do.'
  const found = foundIn(proposal)
  if (!found) return 'There’s nothing to merge right now. I’ll say so when there is.'
  if (await approvalOf(proposals, proposal, found.approve)) return 'You’ve approved it already, and I’ll merge it when its checks have passed.'
  const how = found.change.problem ?? (mergePage ? `To merge it, use your fingerprint here: ${mergePage}${proposal.number}` : readAndMerge(null))
  return `A ✅ doesn’t merge anything. ${how}\n${linkTo(proposal.number)}`
}

/** The owner put a ✅ on `target`, or somebody made it look so. It does nothing, but they're told what does. */
export const answerTick = async (desk: Desk, {id, sender}: MatrixEvent, target: string): Promise<void> => {
  const {settings, matrix} = desk
  const message = sender === settings.owner ? await matrix.event(target) : null
  if (message?.sender === settings.claude) await say(desk, threadOf(message), `approval-${id}`, await whatInstead(desk, message), [sender])
}

const CHANGED = 'It has changed since you opened the page, so I didn’t merge it. Please read it again when its checks are done.'
type Seen = {problem: string} | {problem: null; found: Case; pull: Pull; changes: Changes; isRunning: boolean; description: string}
/** `merging`: what merging the commit that was approved changes. */
const compare = async (desk: Desk, approved: Approved, mayRun: boolean, merging: Promise<Changes | 'conflict'>): Promise<Seen | 'merged'> => {
  const {github, runs, proposals} = desk
  const [known, pull] = await Promise.all([proposals.byNumber(approved.pull), github.pull(approved.pull)])
  if (pull?.state === 'merged' && pull.isOurs) return pull.sha === approved.sha ? 'merged' : {problem: 'It was merged already, but with another commit than the one you approved.'}
  if (known?.run_id && ((await runs.byId(known.run_id))?.pull_number ?? 0) > approved.pull) return {problem: 'I didn’t merge that one, because there’s a newer pull request for this.'}
  if (!pull) throw new Error('GitHub no longer shows the pull request')
  if (pull.state !== 'open') return {problem: 'It was merged or closed already.'}
  const found = await find(desk, pull)
  if (!found) return {problem: 'It isn’t one that I follow.'}
  if (pull.sha !== approved.sha) return {problem: CHANGED}
  if (!pull.isOurs) return {problem: 'It no longer goes into the main branch, so I didn’t merge it.'}
  const description = await sha256(wordsOf(pull))
  const [review, checks] = await Promise.all([found.run && reviewed(desk, found.run, found.proposal, pull, description), github.checks(pull)])
  if (review && (review.isAtIt || review.canBeTold)) return {problem: `I didn’t merge it, because ${FOUND}, and its session has to look into that. I’ll ask you again after that.`}
  if (review?.isMissing) return {problem: 'I can’t read right now what an automatic review found in it, so I didn’t merge it. Please try again in a few minutes. If that goes on for half an hour, I’ll ask you without it.'}
  const isRunning = onlyWaitsForChecks(pull, checks)
  if (isRunning && !mayRun) return {problem: 'I can’t merge it now, because its checks are running again. Please try once more when they’ve passed.'}
  if (!isRunning && outcomeOf(pull, checks) !== 'passed') return {problem: 'I can’t merge it now: its checks haven’t passed, or it doesn’t fit with other changes made since.'}
  const changes = await merging
  if (changes === 'conflict') return {problem: 'It doesn’t fit with other changes made since, so I didn’t merge it.'}
  if (changes.fingerprint !== approved.changes) return {problem: 'The main branch has changed, and merging this would now do something else than you read, so I didn’t merge it. Please read it again.'}
  const mark = review ? review.mark : ''
  if (approved.words !== description + mark && approved.words.startsWith(description)) return {problem: `I didn’t merge it, because what I know of an automatic review of it has changed since you opened the page. Please read it again.`}
  if (approved.words !== description + mark) return {problem: 'Its title or description has changed since you opened the page, so I didn’t merge it. Please read it again.'}
  return {problem: null, found, pull, changes, isRunning, description}
}
/** Looks up whether merging still does exactly what was approved. 'merged' if that is in the main branch already.
 *  `mayRun`: the checks may still run. */
const seeIfSame = async (desk: Desk, approved: Approved, mayRun: boolean): Promise<Seen | 'merged'> => {
  // It takes the longest, so it begins with the rest, and is waited for in any case: it tidies up after itself.
  const merging = desk.github.changes({number: approved.pull, sha: approved.sha})
  const [seen] = await Promise.allSettled([compare(desk, approved, mayRun, merging), merging])
  if (seen.status === 'rejected') throw seen.reason
  return seen.value
}

const REFUSED = 'GitHub refused to merge it. Either the pull request says why, or my app isn’t allowed into the main branch.'
const REMOVED = 'The device that approved it was removed, so I didn’t merge it.'
const INTERRUPTED = 'I was interrupted, and can’t tell whether somebody has objected since, so I didn’t merge it. Please approve it once more.'
const TAKEN_BACK = 'What I had asked you no longer counted by the time I could merge it, so I didn’t. If it’s still right, please approve it once more.'
const WRITTEN = 'Something was written about it before I could merge it, so I didn’t. If it’s still right, please approve it once more.'
/** Merges what the owner signed with a passkey, or says why not. Everything is looked up anew. If its checks still
 *  run, and the chat has asked about it already, it's kept, and merges once they've passed. */
export const mergeSigned = async (desk: Desk, approved: Approved, by: By | null, order: Order): Promise<string | null> => {
  const proposal = await desk.proposals.byNumber(approved.pull)
  const asked = proposal && askedIn(proposal)
  // Asked first, so that whatever is written from now on counts as written after it. But waited for only if it's
  // needed: the homeserver mustn't be able to keep the owner from merging.
  const last = order.isLate ? Promise.resolve(order.noted?.after ?? null) : desk.matrix.messages(null).then(async ({events: [latest]}) => {
    if (latest && asked) await order.note({after: latest.id, asked})
    return latest?.id ?? null
  }).catch(() => null)
  const first = await mergeOnce(desk, approved, by, order, last)
  // Usually because something else was merged at the same moment. If merging still does the same, nobody has to press again.
  const outcome = first === 'changed' ? await mergeOnce(desk, approved, by, order, last) : first
  if (outcome === null) return null
  // An earlier try may have noted it right before it was cut off.
  if (order.isLate && by) await desk.proposals.unsign(approved.pull, approved.sha, by.name)
  await noteRefused(desk, approved)
  const why = outcome === 'changed' ? CHANGED : outcome.why
  // It also counts as changed if the device was removed while this was at work.
  return why === CHANGED && !(by && await desk.proposals.mayMerge(by.id)) ? REMOVED : why
}

/** Has the owner hear when they can approve it again, unless they can already: whatever tells them that this one came to nothing
 *  tells them that, too. Returns what they can approve now. */
const noteRefused = async ({proposals, runs, now}: Desk, approved: Approved): Promise<Found | null> => {
  const {pull: number} = approved
  const proposal = await proposals.byNumber(number)
  const ready = proposal && readyIn(proposal)
  const run = proposal?.run_id ? await runs.byId(proposal.run_id) : null
  if ((run?.pull_number ?? 0) > number) return null // it's about the newer one now
  if (!ready) await proposals.owe(number, keyOf(approved), 'I couldn’t merge it then', now)
  else if (proposal.owed_at !== null) await proposals.settle(number, proposal.owed_at)
  return ready
}

/** Nobody can object in between when it merges at once. After a minute somebody may have, or it was taken back in the chat. */
const whyTooLate = async (desk: Desk, {noted}: Order, proposal: Proposal, thread: string | null): Promise<string | null> => {
  if (!noted || !thread) return INTERRUPTED
  if (askedIn(proposal) !== noted.asked) return TAKEN_BACK
  return await hasObjection(desk, thread, noted.after) ? WRITTEN : null
}

/** `last`: what was written last when it was approved, if that's known. */
const mergeOnce = async (desk: Desk, approved: Approved, by: By | null, order: Order, last: Promise<string | null>): Promise<'changed' | {why: string} | null> => {
  const proposal = await desk.proposals.byNumber(approved.pull)
  const {offer_id: offer = null, ended_because: ended = null} = proposal ?? {}
  // Approved twice. The other one waits for the checks, and the chat says what becomes of it.
  if (order.isLate && proposal && await approvalOf(desk.proposals, proposal, approved)) return null
  const seen = await seeIfSame(desk, approved, offer !== null && ended === null)
  // So that the page shows how it is now. A failure is made up for later.
  const lookNow = () => look(desk, approved.pull).catch(error => console.error('Couldn’t look again', error))
  // Perhaps by us, in a call that was cut off right after merging.
  if (seen === 'merged') {
    await lookNow()
    return null
  }
  if (seen.problem !== null) {
    await lookNow()
    return {why: seen.problem}
  }
  if (!by) return {why: REMOVED}
  const {found, pull, changes, isRunning, description} = seen
  const problem = whyNoButton(changes) ?? (order.isLate ? await whyTooLate(desk, order, found.proposal, found.run?.thread_id ?? found.proposal.message_id) : null)
  if (problem) return {why: problem}
  if (isRunning) {
    const after = await last
    if (!after) throw new Error('The homeserver doesn’t show the room')
    const isKept = await desk.proposals.keepSignature({pull: pull.number, message_id: offer!, passkey: by.id, about: keyOf(approved), after_id: after}, proposal!.asks, order.once, desk.now)
    await lookNow() // also merges it if they have passed by now: whoever noticed that may not have seen this
    return isKept ? null : {why: CHANGED}
  }
  const isAsItWas = async () => (await Promise.all([
    desk.github.mainCommit().then(main => main === changes.main),
    found.run ? isBeingFixed(desk, found.run, pull.number, {sha: pull.sha, description}).then(isIt => !isIt) : true,
  ])).every(Boolean)
  // The order last: GitHub can take its time, and meanwhile the device can have been removed.
  const kept = await merge(desk, found, pull, changes, by.name, async () => await isAsItWas() && await order.counts())
  if (kept === null || kept === 'changed') return kept
  return {why: {refused: REFUSED, 'not allowed': `I didn’t merge it, because ${NOT_ALLOWED}. It also takes that if only the main branch has changed one since this began. On GitHub, its permission “Workflows” has to be “Read and write”, and the owner has to accept that for this repository.`}[kept]}
}

/** Tells the owner in the thread about a pull request, or in the room if it has none, why their approval came to nothing. */
export const sayRefused = async (desk: Desk, approved: Approved, once: string, why: string): Promise<void> => {
  const {pull: number, sha} = approved
  const {settings: {owner}, github, proposals, mergePage} = desk
  // It may have been merged since, or GitHub had only not answered in time.
  const pull = await github.pull(number).catch(() => null)
  if (pull?.state === 'merged' && pull.isOurs && pull.sha === sha) return
  const ready = await noteRefused(desk, approved)
  const proposal = await proposals.byNumber(number)
  const whatNow = ready ? `${mergePage}${number}` : proposal?.state === 'open' && proposal.owed_at !== null ? `I’ll say so here when it can be approved again.\n${linkTo(number)}` : linkTo(number)
  await say(desk, proposal && await threadAbout(desk, proposal), `refused-${once}`, `You approved this on the page for merging, but that didn’t go through. ${why}\n${whatNow}`, [owner])
}

/** Shows when a merged change is live, or says once that it isn't though it should be. */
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
    if (failure) await tell(desk, found, `${sha}-live`, `It’s live, but the last deploy reported a problem: ${failure}`)
    const [shown, hears] = [(await shownOn(desk, found))!, found.run?.asker ?? desk.settings.owner]
    // A later change of the thread isn't live by that, and gets its own 🚀, which is only for whoever asked for that one.
    const later = shown === found.run?.thread_id ? await proposals.laterAsker(proposal) : null
    const isShown = later === null ? await mark(desk, shown, number, LIVE, failure ? undefined : hears) : later === hears
    if (!isShown && !failure) await tell(desk, found, `${sha}-live`, 'It’s live.')
    // Another failure has it all done again the next minute.
    await keepDevice(desk, found).catch(error => { if (!(error instanceof Refusal)) throw error })
    return void await proposals.update(proposal, {live_at: now})
  }
  if (proposal.deploy_failed_at !== null || (!failure && now - proposal.merged_at < PATIENCE)) return
  await tell(desk, found, `${sha}-failed`, failure
    ? `It’s merged, but putting it live didn’t work. The owner can see why, and try again with “Run workflow”: ${failure}`
    : 'It’s merged, but not live after three hours. Maybe putting changes live by itself is turned off. The owner can look here: '
      + `https://github.com/${REPOSITORY}/actions/workflows/deploy.yml`, [desk.settings.owner])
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

/** Says once when a request came to nothing. `run`: one of `runs.open`, which leaves out those whose session said its last words.
 *  `requests`: those that have a pull request. Null if GitHub doesn't answer. */
export const catchUp = async (desk: Desk, run: Run, requests: Set<string> | null): Promise<void> => {
  if (run.state !== 'working' || run.pull_number !== null || requests?.has(run.id) || run.overdue_at !== null || desk.now - run.created_at < PATIENCE) return
  if (run.stop_at !== null || isListening(run, desk.now)) return
  await tellAsker(desk, run, 'overdue', (requests
    ? 'No pull request has come out of this after three hours. '
    : 'I don’t know whether a pull request came out of this, because I can’t read GitHub. ')
    + (run.session_url ? `The session may have a question, or an answer: ${run.session_url}` : 'It probably never started. Please ask again.'))
  await desk.runs.update(run, {overdue_at: desk.now})
}

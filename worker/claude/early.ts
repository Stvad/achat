// An approval given while the checks still run. It waits here, for exactly what was approved, until they
// have passed. Anything else ends it, and then somebody has to look again.
import type {Approved} from '../../merge/door'
import {showInstead, tellAsker, type Desk} from './desk'
import type {Changes, Checks, Pull} from './github'
import type {Proposal} from './proposals'
import type {Run} from './runs'
import {parseApproval} from './request'
import {mayMerge} from './touched'

export interface Approval extends Approved {
  id: string
  message_id: string
  person: string
  at: number
}

/** What a result is about, for `reported`. */
export const keyOf = ({sha, changes, words}: Approved) => [sha, changes, words].join('-')

/** Only now nothing but the checks can still change what becomes of it: a draft is still being reviewed. */
export const onlyWaitsForChecks = (pull: Pull, checks: Checks): boolean => pull.isOurs && !pull.draft && !pull.conflicts && checks.state === 'running'

/** When somebody last wrote in the thread or stopped the session. An approval from before that may not be meant any more. */
const newsAt = ({written_at: writtenAt, stop_at: stopAt}: Run) => Math.max(writtenAt ?? 0, stopAt ?? 0)

/** Why neither the message that asked early nor the approvals on it count any more, or null if they do.
 *  `now` is what there is to approve now, if there's something. */
export const whyOver = (run: Run, {reported}: Proposal, approvals: Approval[], pull: Pull, state: 'passed' | 'failed' | 'conflict' | null, now: Approved): string | null =>
  !pull.isOurs ? 'it no longer goes into the main branch'
    : pull.draft ? 'it’s a draft again'
    : !reported?.startsWith(pull.sha) || approvals.some(({sha}) => sha !== now.sha) ? 'it has changed since'
    : state === 'failed' ? 'its checks failed'
    : state === 'conflict' ? 'it doesn’t fit with other changes made since'
    : !reported.startsWith(keyOf(now)) || approvals.some(approval => keyOf(approval) !== keyOf(now)) ? 'its description or what merging it does has changed'
    : approvals.length && approvals.every(({at}) => at < newsAt(run)) ? 'something was written here since'
    : null

/** Has the message that asked early say that it no longer counts, and tells whoever approved it. */
export const end = async (desk: Desk, run: Run, proposal: Proposal, approvals: Approval[], why: string): Promise<Proposal> => {
  const {number, offer_id: offer} = proposal
  if (approvals.length) await tellAsker(desk, run, `${number}-${approvals.at(-1)!.id}-over`, `I haven’t merged it, because ${why}. So the ✅ no longer counts. I’ll ask for a new one when there’s something to approve.`, approvals.map(({person}) => person))
  if (offer) await showInstead(desk, offer, `${run.id}-${number}-over-${desk.now}`, `This no longer counts, because ${why}. When there’s something to approve, I’ll post a new message.`)
  await desk.proposals.forgetApprovals(number)
  return desk.proposals.update(proposal, {offer_id: null, reported: null})
}

/** Whether one of the approvals is still there and enough for what it would merge. Those that were taken back are forgotten. */
export const isApproved = async ({matrix, proposals, settings}: Desk, run: Run, approvals: Approval[], changes: Changes): Promise<boolean> => {
  let isEnough = false
  for (const {id, message_id: message, person, at} of approvals) {
    const reaction = await matrix.event(id)
    if (!reaction || parseApproval(reaction) !== message) await proposals.takeBack(id)
    else isEnough ||= at >= newsAt(run) && mayMerge(settings.people.get(person), changes)
  }
  return isEnough
}

/** Whether what was written in the thread may still change it: it came after the commit, or the session hasn't got it yet. */
export const hasOpenWish = async ({runs}: Desk, run: Run, {seen_at: seenAt}: Proposal): Promise<boolean> =>
  (run.written_at ?? 0) > seenAt! || (await runs.waiting(run)).some(({from_achat: fromAchat}) => !fromAchat)

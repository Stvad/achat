// The message about a pull request is changed without a sound, however often it asks anew. One thing the owner has to hear
// of: they had approved it, and that no longer counts. It's noted when that happens, and said once it can be approved
// again, so that it's one message, at the moment when they can do something about it.
import {say, type Desk} from './desk'
import {foundIn, type Found} from './found'
import type {Approved} from '../../merge/door'
import {approvalOf, CHANGES, contentOf, keyOf} from './early'
import {isMerged, type Proposal} from './proposals'
import {linkTo, readAndMerge} from './report'
import {UNSEEN} from './touched'

/** After that they hear that it takes longer. */
const PATIENCE = 3 * 60 * 60 * 1000
const MINUTE = 60 * 1000

/** What the owner can merge now, with the button or on their computer. Null if somebody else has to do something first. */
export const readyIn = (proposal: Proposal): Found | null => {
  const found = foundIn(proposal)
  return found && !found.change.parts.includes(UNSEEN) ? found : null
}

/** Whom to notify as well when something is said that they may be waiting for. */
export const whoWaits = ({settings}: Desk, {owed_at: at}: Proposal): string[] => (at === null ? [] : [settings.owner])

/** To add to such a message. Empty if they aren't. */
export const lostApproval = ({owed_because: because}: Proposal): string => (because === null ? '' : `The owner’s approval no longer counts, because ${because}.`)

const ALSO = 't has also changed since you approved it, so please read it again'
/** `isOther`: what they had approved is something else by now. `isSaid`: the reason says so. */
const compare = ({owed_because: because, owed_about: about}: Proposal, now: Approved) => ({
  isOther: about !== null && contentOf(about) !== contentOf(keyOf(now)), isSaid: CHANGES.some(one => one === because),
})

/** For a message that's new and asks the owner, so that they needn't get another one about their last approval. */
export const withOwed = (proposal: Proposal, reasons: string[], now: Approved): string[] => {
  const {isOther, isSaid} = compare(proposal, now)
  return proposal.owed_because === null ? reasons : [`the last approval no longer counts, since ${proposal.owed_because}${isOther && !isSaid ? ` (i${ALSO})` : ''}`, ...reasons]
}

export const threadAbout = async ({runs}: Desk, {run_id: run, message_id: message}: Proposal): Promise<string | null> =>
  run === null ? message : (await runs.byId(run))?.thread_id ?? null

/** Says it if it's time. Safe to repeat. */
export const sayOwed = async (desk: Desk, number: number): Promise<void> => {
  const {proposals, settings, mergePage, now} = desk
  const proposal = await proposals.byNumber(number)
  if (!proposal || proposal.owed_at === null || proposal.state !== 'open' || isMerged(proposal)) return
  const {owed_at: since, owed_told_at: toldAt} = proposal
  const found = foundIn(proposal)
  if (found && await approvalOf(proposals, proposal, found.approve)) return void await proposals.settle(number, since)
  // They have approved it again, or are about to read why that came to nothing. That says what to do, too.
  if (await proposals.isBeingMerged(number, now)) return void await proposals.lookAt(number, now + MINUTE)
  const thread = await threadAbout(desk, proposal)
  if (!thread) return
  const tell = (occasion: string, whatNow: string) =>
    say(desk, thread, `owed-${number}-${since}-${occasion}`, `${lostApproval(proposal)} ${whatNow}\n${linkTo(number)}`, [settings.owner])
  const ready = readyIn(proposal)
  if (ready) {
    const {isOther, isSaid} = compare(proposal, ready.approve)
    await tell('ready', `${!isOther ? '' : isSaid ? 'Please read it again. ' : `I${ALSO}. `}It takes another one now. ${ready.change.problem ?? readAndMerge(mergePage && `${mergePage}${number}`)}`)
    return void await proposals.settle(number, since)
  }
  if (toldAt !== null) return
  if (now - since < PATIENCE) return void await proposals.lookAt(number, since + PATIENCE)
  await tell('waiting', 'It can’t be approved again yet. I’ll say so here when it can.')
  await proposals.noteWaiting(number, now)
}

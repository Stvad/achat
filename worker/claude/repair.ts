// When a request's pull request can't go in as it is, its session deals with that, not the person who
// asked. If the session has ended, another one goes on with the request.
import {goOn} from './asking'
import {mention, type Desk} from './desk'
import type {Pull} from './github'
import type {Proposal} from './proposals'
import type {Run} from './runs'
import {isListening} from './talk'

const HOUR = 60 * 60 * 1000
const DAY = 24 * HOUR
const TRIES = 3
/** Time for a session to push something, before it's told of the next change to main. */
const AT_IT = 2 * HOUR
const PATIENCE = 3 * HOUR

export type Problem = 'failed' | 'conflict'

const instructions = (problem: Problem, checks: string): string => problem === 'conflict'
  ? 'Your pull request no longer fits with other changes made since. Merge the newest origin/main into your branch, keep what the request asked for and what the others changed, run the checks, and push. Don’t start over.'
  : `The checks of your pull request failed on GitHub: ${checks} Find out why, fix it, run the checks, and push. If your change can’t be the cause, merge the newest origin/main and push that, or an empty commit if there’s nothing new, so that they run again. Say in the description what failed. Never make a test weaker for it.`

/** Has a session deal with it, unless one is at it already. False if somebody has to look, because
 *  that led nowhere. */
export const repair = async (desk: Desk, run: Run, proposal: Proposal, {number, sha}: Pull, problem: Problem, checks: string): Promise<boolean> => {
  const {github, builder, settings, runs, proposals, now} = desk
  if (run.stop_at !== null) return true // it was told to leave this alone
  const isThere = isListening(run, now)
  const age = now - (proposal.repair_at ?? 0)
  if (isThere && proposal.repair_key !== null && proposal.repair_sha === sha && age < AT_IT) return true
  // The same conflict comes back only when main has moved, and failed checks only with a new commit.
  const key = problem === 'conflict' ? `${sha} ${await github.mainCommit()}` : sha
  if (proposal.repair_key === key) return age < PATIENCE
  const role = settings.people.get(run.asker)
  if (proposal.repair_tries >= TRIES || !role || !builder.worksFor(role)) return false
  // Not one of the owner's requests, but no more of them than of those.
  if (!isThere && await runs.restarts(now - DAY) >= settings.dailyLimit) return true
  if (!await proposals.beginRepair(number, key, sha, now)) return true

  const occasion = `repair-${number}-${proposal.repair_tries + 1}-${now}`
  const [text, remark] = [instructions(problem, checks), problem === 'conflict' ? 'Main has changed, so I’m having this brought up to date.' : 'The checks failed, so I’m having that looked into.']
  try {
    if (isThere && await runs.addFollowUp(run, {event_id: occasion, sender: settings.claude, text, refers_to: '[]', written_at: now, is_ours: 1})) await mention(desk, run, occasion, remark)
    else {
      const {problem: refusal, sessionUrl} = await goOn(desk, run, number, text)
      if (refusal) throw new Error(`No session for a repair: ${refusal}`)
      await mention(desk, run, occasion, `${remark}${sessionUrl ? ` You can watch here: ${sessionUrl}` : ''}`)
    }
  } catch (error) {
    // It counts as a try. The next look makes another.
    await proposals.repairAgain(number)
    throw error
  }
  return true
}

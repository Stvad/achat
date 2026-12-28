// When a request's pull request can't go in as it is, its session deals with that, not the person who
// asked. If the session has ended, another one goes on with the request.
import {goOn} from './asking'
import {mayAsk, type Desk} from './desk'
import type {Pull} from './github'
import type {Proposal} from './proposals'
import {isReview} from './review'
import type {Run} from './runs'
import {isListening} from './talk'

const MINUTE = 60 * 1000
const HOUR = 60 * MINUTE
const TRIES = 3
/** Time for a session to push something, before it's told of the next change to main. */
const AT_IT = 2 * HOUR
const PATIENCE = 3 * HOUR

export type Problem = 'failed' | 'conflict'
/** Says what's being done about it, without notifying anybody. That's never worth failing anything else for. */
export type Remark = (occasion: string, words: string) => Promise<void>

export const PUSH = 'run `pnpm quick` with the browser scenarios that it concerns, push, and wait for GitHub’s checks as your instructions say'
const instructions = (problem: Problem, checks: string): string => problem === 'conflict'
  ? `Your pull request no longer fits with other changes made since. Merge the newest \`main\` into your branch, with the commands in your instructions, keep what the request asked for and what the others changed, then ${PUSH}. Don’t start over.`
  : `The checks of your pull request failed on GitHub, in this repository’s own run: ${checks} Read what failed there, with \`gh api repos/Stvad/achat/actions/runs/<its number>/jobs\` and the logs of the job. Fix it, then ${PUSH}. If your change can’t be the cause, merge the newest \`main\` with the commands in your instructions and push that, or an empty commit if there’s nothing new, so that they run again, and say in the description what failed. Never make a test weaker for it.`

/** Has a session deal with it, unless one is at it already. Returns why somebody has to look instead, or
 *  null if nobody has to. */
export const repair = async (desk: Desk, {id}: Run, {fresh_at: freshAt}: Proposal, pull: Pull, problem: Problem, checks: string, remark: Remark): Promise<string | null> => {
  const {number, sha} = pull
  const {github, runs, proposals, now} = desk
  const run = (await runs.byId(id))! // as it is now: somebody may have said “stop” a moment ago
  if (run.stop_at !== null) return 'Its session was told to stop, so nobody is looking into it. To go on, write “@Claude …” here.'
  if (!await mayAsk(desk, run.asker, run.asked_at ?? run.created_at)) return 'I can’t have that looked into for whoever asked. The owner can take it over.'

  const isThere = isListening(run, now)
  const made = (await proposals.repairs(number)).filter(one => one.at >= (freshAt ?? 0) && !one.was_lost && !isReview(one))
  const [tries, refusals] = [made.filter(one => one.problem === null), made.filter(one => one.problem !== null)]
  const latest = tries.at(-1)
  if (isThere && latest?.sha === sha && now - latest.at < AT_IT) return null
  // The same conflict comes back only when main has moved, and failed checks only with a new commit.
  const key = problem === 'conflict' ? `${sha} ${await github.mainCommit()}` : sha
  const same = tries.findLast(one => one.key === key)
  if (same && now - same.at < PATIENCE) return null
  const hint = `${run.session_url ? `The last session may say why: ${run.session_url} ` : ''}Write “@Claude …” here with what to do, or close the pull request.`
  if (same || tries.length >= TRIES) return `I had it looked into ${tries.length === 1 ? 'once' : `${tries.length} times`}, without success. ${hint}`
  const refusal = refusals.at(-1)
  if (refusals.length >= TRIES) return `I couldn’t start a session for it: ${refusal!.problem}`
  if (refusal && now - refusal.at < HOUR) return null

  const outcome = await handOver(desk, run, pull, key, instructions(problem, checks),
    problem === 'conflict' ? 'I’m having this brought up to date, because the app has changed meanwhile.' : 'I’m having this looked into, because its checks failed.', remark)
  if (outcome === 'later') throw new Error('The session was told of something else a moment ago, or has just ended')
  return null
}

/** Tells the session at work, or starts one that goes on with the request. `key`: what it's about. `words`: what
 *  people read of it. `others`: somebody else's words that belong to it. `later`: the next look should try again. */
export const handOver = async (desk: Desk, run: Run, {number, sha}: Pull, key: string, text: string, words: string, remark: Remark, others: string[] = []): Promise<'told' | 'later' | 'refused'> => {
  const {settings, runs, proposals, now} = desk
  const isThere = isListening(run, now)
  const claimed = await proposals.claimRepair({number, sha, key, at: now, is_start: isThere ? 0 : 1}, settings.dailyLimit)
  // Another look was faster, or that's all for today.
  if (!claimed) return (await proposals.repairs(number)).some(one => !one.was_lost && now - one.at < MINUTE) ? 'later' : 'refused'
  if (isThere) {
    const isTold = await runs.addFollowUp(run, {event_id: `repair-${claimed}`, sender: settings.claude, text, refers_to: JSON.stringify(others), written_at: now, from_achat: 1})
    // If not, it has just ended or was told to stop, and the next look sees which.
    if (!isTold) {
      await proposals.repairLost(claimed)
      return 'later'
    }
    await remark(`repair-${claimed}`, words)
    return 'told'
  }
  const outcome = await goOn(desk, run, number, text, others).catch(async error => {
    await proposals.repairLost(claimed) // no session has heard of it, and the next look comes soon
    throw error
  })
  if (outcome.problem !== undefined) {
    await proposals.repairRefused(claimed, outcome.problem)
    return 'refused'
  }
  await remark(`repair-${claimed}`, `${words}${outcome.sessionUrl ? ` You can watch here: ${outcome.sessionUrl}` : ''}`)
  return 'told'
}

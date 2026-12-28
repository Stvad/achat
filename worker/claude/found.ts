// What the last look at a pull request found that the owner could merge with a passkey. It's kept so
// that the page for that asks nobody else: anyone can open it.
import type {Approved, View} from '../../merge/door'
import type {Changes, Pull} from './github'
import type {Proposal} from './proposals'
import {partsOf} from './report'
import {sensitiveParts, whyNoButton, workflowsIn} from './touched'
import {readable} from './words'

type Change = NonNullable<View['change']>
const plain = (words: string) => readable(words).trim()

export interface Found {
  change: Change
  approve: Approved
}

const read = ({found}: Proposal): Found | null => (found === null ? null : JSON.parse(found) as Found)

/** What the owner can approve now, or why not. While its checks run, that's only what the chat has asked about. */
export const foundIn = (proposal: Proposal): Found | null => {
  const found = proposal.state === 'open' ? read(proposal) : null
  return found?.change.isRunning && (proposal.offer_id === null || proposal.ended_because !== null) ? null : found
}

/** Whether that's the commit and the words of `pull`, so that the page may go on showing it once that's merged. */
export const isFoundOf = (proposal: Proposal, pull: Pull, description: string): boolean => {
  const approve = read(proposal)?.approve
  return approve?.sha === pull.sha && approve.words.startsWith(description)
}

/** What was merged, to read later. The commit is compared for what was merged before `finish` cleared what doesn't fit. */
export const mergedIn = (proposal: Proposal): Change | null => {
  const change = proposal.state === 'merged' ? read(proposal)?.change : null
  return change && change.commit === proposal.seen_sha ? {...change, problem: null, isRunning: false} : null
}

/** `words`: the hash of what it says about itself, and a mark of what a review found and nobody has looked into. `review`: the same for people. `since`: when we first saw its commit. `isRunning`: its checks are. */
export const foundOf = (pull: Pull, changes: Changes, words: string, since: number, isRunning: boolean, review: string[] = []): Found => {
  const {title, changed, untested, hasMore} = partsOf(pull)
  return {
    change: {
      commit: pull.sha, since, version: `${pull.sha}-${changes.fingerprint}-${words}`,
      title: plain(title), what: plain(changed), notTested: plain(untested), hasMore,
      files: changes.files.map(({path, added, removed}) => ({path: plain(path), added, removed})), parts: sensitiveParts(changes), problem: whyNoButton(changes), workflows: workflowsIn(changes.files), isRunning, isApproved: false, review: review.join(', and ') || null,
    },
    approve: {pull: pull.number, sha: pull.sha, changes: changes.fingerprint, words},
  }
}

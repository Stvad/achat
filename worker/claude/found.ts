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

/** What the owner can approve now, or why not. While its checks run, that's only what the chat has asked about. */
export const foundIn = ({state, found: json, offer_id: offer, ended_because: ended}: Proposal): Found | null => {
  const found = state === 'open' && json !== null ? JSON.parse(json) as Found : null
  return found?.change.isRunning && (offer === null || ended !== null) ? null : found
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

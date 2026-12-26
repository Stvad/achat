// What the last look at a pull request found that the owner could merge with a passkey. It's kept so
// that the page for that asks nobody else: anyone can open it.
import type {Approved, View} from '../../merge/door'
import {plain} from './desk'
import type {Changes, Pull} from './github'
import {partsOf} from './report'
import {sensitiveParts, whyNoButton} from './touched'

type Change = NonNullable<View['change']>
export interface Found {
  change: Change
  approve: Approved
}

/** `words`: the hash of what it says about itself. */
export const foundOf = (pull: Pull, changes: Changes, words: string): Found => {
  const {title, changed, untested} = partsOf(pull)
  return {
    change: {
      commit: pull.sha, version: `${pull.sha}-${changes.fingerprint}-${words}`,
      title: plain(title), what: plain(changed), notTested: plain(untested),
      files: changes.files.map(({path, added, removed}) => ({path: plain(path), added, removed})), parts: sensitiveParts(changes), problem: whyNoButton(changes),
    },
    approve: {pull: pull.number, sha: pull.sha, changes: changes.fingerprint, words},
  }
}

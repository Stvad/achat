// What the last look at a pull request found that the owner could merge with a passkey. It's kept so
// that the page for that asks nobody else: anyone can open it.
import type {Approved, View} from '../../merge/door'
import type {Changes, Pull} from './github'
import {partsOf} from './report'
import {sensitiveParts, whyNoButton} from './touched'
import {readable} from './words'

type Change = NonNullable<View['change']>
const plain = (words: string) => readable(words).trim()

export interface Found {
  change: Change
  approve: Approved
}

/** `words`: the hash of what it says about itself. `since`: when we first saw its commit. */
export const foundOf = (pull: Pull, changes: Changes, words: string, since: number): Found => {
  const {title, changed, untested, hasMore} = partsOf(pull)
  return {
    change: {
      commit: pull.sha, since, version: `${pull.sha}-${changes.fingerprint}-${words}`,
      title: plain(title), what: plain(changed), notTested: plain(untested), hasMore,
      files: changes.files.map(({path, added, removed}) => ({path: plain(path), added, removed})), parts: sensitiveParts(changes), problem: whyNoButton(changes),
    },
    approve: {pull: pull.number, sha: pull.sha, changes: changes.fingerprint, words},
  }
}

// What a change touches, by its files, and whether that needs somebody's eyes. This keeps mistakes
// out, not attackers: code in any part of the app can read what the app can.
import type {ChangedFile, Changes} from './github'
import {mayApprove, type Role} from './settings'

/** What decides whether checks pass, and nothing else. In `scripts/` by name, so that a new one isn't among
 *  them: it may run beside the key that deploys. */
const CHECKS = /^(scripts\/((check|crowd|fuzz|homeserver)(\.test)?|browser-test|claude-test|local-worker|merge-test|mutate|push-test|quick|tasks|service-worker\.test|styles\.test|browser\/[\w-]+)\.mjs|eslint-rules\/[\w-]+\.js|eslint\.config\.js|tsconfig\.json|vitest\.config\.ts)$/

// The first that matches a file names it. The words finish "it changes …".
const AREAS: [RegExp, string][] = [
  [/^\.github\//, 'how checks and deploys run'],
  [/^merge\//, 'merging with a passkey'],
  [CHECKS, 'the checks themselves, so that they passed says less'],
  [/^(src\/)?engine\//, 'the engine, which holds keys and messages'],
  [/^(worker|shared)\//, 'the server part, which also decides who may approve'],
  [/^(public\/_headers|wrangler\.jsonc|index\.html)$/, 'the security settings'],
  [/^(package\.json|pnpm-.*\.yaml|\.npmrc|\.pnpmfile.*)$/, 'which code by others achat runs'],
  [/^src\/(main\.tsx|app\/(App|SignIn|RecoveryBanner|OldVersionBanner)\.|chat\/(core|engineChat)\.)/, 'signing in, recovery, or how achat starts'],
  [/^src\/(app\/TrustNote|chat\/(trust|lookalike|joining|replies)|features\/(replies|startChat))\./, 'the trust warnings, or who gets keys'],
  [/^public\/[^/]+\.(png|svg|webmanifest)$/, 'the app’s icons, or how it’s installed'],
  [/^src\/facets\//, 'how features plug into the app'],
  [/^public\/.*\.js$|^src\/app\/updates\./, 'the service worker or updates, which can change every page'],
  // In any folder, because Claude reads them there too. And what people paste into a terminal.
  [/(^|\/)((AGENTS|CLAUDE)(\.local)?\.md$|\.claude\/)|^(docs\/(?!roadmap\.md$)|README\.md$)/i, 'the documents that Claude and people work by'],
  [/^(scripts\/[^/]+|eslint-rules\/.*|tsconfig[^/]*|[^/]*\.config\.[a-z]+|.*\.testing\.tsx?)$/, 'the tools that test, build and deploy'],
]
const TEST = /\.test\.(tsx?|mjs)$|^scripts\/browser\/.*\.scenario\.mjs$/
const PLAIN = /^(src\/(app|chat|features)\/.*\.(tsx?|css)$|src\/styles\.css$|scripts\/browser\/.*\.(scenario\.mjs|webm|ogg|png)$|docs\/roadmap\.md$)/
/** What a line has to do with when it isn't only about looks, wherever it is. Test files are in here
 *  because their own lines aren't looked at, so nothing in the app may use them. */
const DELICATE = /trust|crypt|recover|sign.?out|erase|verif|indexedDB|(local|session)Storage|cookie|fetch\(|XMLHttp|WebSocket|importScripts|import\(|eval\(|innerHTML|new Function|\.(test|testing|scenario)(\.\w+)?['"`]/i

const WEAKER_TEST = 'a test that was there, which may check less now'
const DELICATE_LINE = 'a line about trust, keys, stored data or other addresses'
const TOO_LONG = 'a file that GitHub doesn’t show in full'
const UNKNOWN = 'a part I have no rule for'
const UNSEEN = 'something that its page on GitHub may not show'

const areasOf = ({path, removed, isNew, lines}: ChangedFile): string[] => {
  const [, words] = AREAS.find(([pattern]) => pattern.test(path)) ?? []
  if (words) return [words]
  if (!PLAIN.test(path)) return [UNKNOWN]
  if (TEST.test(path)) return !isNew && removed > 0 ? [WEAKER_TEST] : []
  if (!/\.(tsx?|css)$/.test(path)) return []
  return lines === null ? [TOO_LONG] : lines.some(line => DELICATE.test(line)) ? [DELICATE_LINE] : []
}

/** Why somebody should look: the sensitive parts it changes. Empty for a plain change. */
export const sensitiveParts = ({files, isOnPage}: Changes): string[] => {
  const found = new Set(files.flatMap(areasOf))
  return [...isOnPage ? [] : [UNSEEN], ...[...AREAS.map(([, words]) => words), WEAKER_TEST, DELICATE_LINE, TOO_LONG, UNKNOWN].filter(words => found.has(words))]
}

/** What no ✅ merges, whoever's it is: the room isn't encrypted, so its homeserver could forge one. That's
 *  what runs beside a key, on the server or when deploying, and what could take the place of the page on
 *  which the owner merges with a passkey: the service worker, its headers, or another file at its address.
 *  Not the tests of the app: new features add theirs. */
const NEEDS_THE_OWNER = /^(\.github\/|(merge|worker|shared)\/|public\/(?![^/]+\.(png|svg|webmanifest)$)|wrangler\.jsonc$|scripts\/[^/]+$|eslint-rules\/|package\.json$|pnpm-[^/]*\.yaml$|\.npmrc$|\.pnpmfile|tsconfig[^/]*$|[^/]*\.config\.[a-z]+$)/
/** Programs obey such files just because they're there. A `.env`, for one, can redirect a deploy. */
const HIDDEN = /(^|\/)\./
const approverOfFile = (file: ChangedFile) =>
  CHECKS.test(file.path) ? 'owner' : NEEDS_THE_OWNER.test(file.path) || HIDDEN.test(file.path) || areasOf(file).includes(UNKNOWN) ? null : 'admin'

/** Whose ✅ is enough. A change to the checks can make them pass, so for that only the owner's. Nobody's
 *  for what runs beside a key, nor for what we know nothing about: it could be the next file that some
 *  program obeys. Nor for what nobody could have read on GitHub. */
export const approverOf = ({files, complete, isOnPage}: Changes): 'admin' | 'owner' | null => {
  const approvers = files.map(approverOfFile)
  return !complete || !isOnPage || approvers.includes(null) ? null : approvers.includes('owner') ? 'owner' : 'admin'
}

/** Why the owner can't merge it with a passkey either. Null if they can. */
export const whyNoButton = ({files, complete, isOnPage}: Changes): string | null =>
  !complete ? 'It changes more files than GitHub lists, so nobody can see here what it does. That needs the owner’s computer.'
    : files.some(({path}) => path.startsWith('.github/')) ? 'It changes how checks and deploys run, and GitHub doesn’t let me merge that. It needs the owner’s computer.'
    : !isOnPage ? 'Merging it changes something that its page on GitHub may not show. Its branch has to take in the newest main branch first.' : null

export const mayMerge = (role: Role | undefined, changes: Changes): boolean => {
  const approver = approverOf(changes)
  return approver === 'admin' ? mayApprove(role) : approver === 'owner' && role === 'owner'
}

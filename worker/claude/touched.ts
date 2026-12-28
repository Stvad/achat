// What a change touches, by its files, and whether that needs somebody's eyes. This keeps mistakes
// out, not attackers: code in any part of the app can read what the app can.
import type {ChangedFile, Changes} from './github'

/** What decides whether checks pass, and nothing else. In `scripts/` by name, so that a new one isn't among
 *  them: it may run beside the key that deploys. */
const CHECKS = /^(scripts\/((check|crowd|fuzz|homeserver)(\.test)?|browser-test|claude-test|local-worker|merge-test|mutate|push-test|quick|tasks|service-worker\.test|styles\.test|browser\/[\w-]+)\.mjs|eslint-rules\/[\w-]+\.js|eslint\.config\.js|tsconfig\.json|vitest\.config\.ts)$/

// The first that matches a file names it. The words finish "it changes …".
const AREAS: [RegExp, string][] = [
  [/^\.github\//, 'how checks and deploys run'],
  [/^merge\//, 'merging with a passkey'],
  [CHECKS, 'the checks themselves, so that they passed says less'],
  [/^(src\/)?engine\//, 'the engine, which holds keys and messages'],
  [/^(worker|shared)\//, 'the server part, which also decides what gets merged'],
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
/** A file that GitHub runs, by its name alone. One with an unusual name doesn't count: it might not read as what it is. */
const WORKFLOW = /^\.github\/workflows\/[\w.-]+\.ya?ml$/
const TEST = /\.test\.(tsx?|mjs)$|^scripts\/browser\/.*\.scenario\.mjs$/
const PLAIN = /^(src\/(app|chat|features)\/.*\.(tsx?|css)$|src\/styles\.css$|scripts\/browser\/.*\.(scenario\.mjs|webm|ogg|png)$|docs\/roadmap\.md$)/
/** Programs obey such files just because they're there. A `.env`, for one, can redirect a deploy. */
const HIDDEN = /(^|\/)\./
/** What a line has to do with when it isn't only about looks, wherever it is. Test files are in here
 *  because their own lines aren't looked at, so nothing in the app may use them. */
const DELICATE = /trust|crypt|recover|sign.?out|erase|verif|indexedDB|(local|session)Storage|cookie|fetch\(|XMLHttp|WebSocket|importScripts|import\(|eval\(|innerHTML|new Function|\.(test|testing|scenario)(\.\w+)?['"`]/i

const WEAKER_TEST = 'a test that was there, which may check less now'
const DELICATE_LINE = 'a line about trust, keys, stored data or other addresses'
const TOO_LONG = 'a file that GitHub doesn’t show in full'
const UNKNOWN = 'a part I have no rule for'
const TOO_MANY = 'more files than GitHub lists'
/** Then nobody can approve it until somebody has brought its branch up to date. */
export const UNSEEN = 'something that its page on GitHub may not show'

const areasOf = ({path, removed, isNew, lines}: ChangedFile): string[] => {
  const [, words] = AREAS.find(([pattern]) => pattern.test(path)) ?? []
  if (words) return [words]
  if (!PLAIN.test(path) || HIDDEN.test(path)) return [UNKNOWN]
  if (TEST.test(path)) return !isNew && removed > 0 ? [WEAKER_TEST] : []
  if (!/\.(tsx?|css)$/.test(path)) return []
  return lines === null ? [TOO_LONG] : lines.some(line => DELICATE.test(line)) ? [DELICATE_LINE] : []
}

/** Why somebody should look: the sensitive parts it changes. Empty for a plain change. */
export const sensitiveParts = ({files, complete, isOnPage}: Changes): string[] => {
  const found = new Set(files.flatMap(areasOf))
  return [...complete ? [] : [TOO_MANY], ...isOnPage ? [] : [UNSEEN], ...[...AREAS.map(([, words]) => words), WEAKER_TEST, DELICATE_LINE, TOO_LONG, UNKNOWN].filter(words => found.has(words))]
}

/** The files among these that GitHub runs, with the secrets for deploying within reach. Our app may change them only with
 *  a passkey, and the page for that names them. */
export const workflowsIn = (files: Pick<ChangedFile, 'path'>[]): string[] => [...new Set(files.map(({path}) => path).filter(path => WORKFLOW.test(path)))]

/** Why the owner can't merge it with a passkey. Null if they can. */
export const whyNoButton = ({files, complete, isOnPage}: Changes): string | null =>
  !complete ? 'It changes more files than GitHub lists, so nobody can see here what it does. That needs the owner’s computer.'
    : files.some(({path}) => path.startsWith('.github/') && !WORKFLOW.test(path)) ? 'It changes something in .github/ other than a workflow. That needs the owner’s computer.'
    : !isOnPage ? 'Merging it changes something that its page on GitHub may not show. Its branch has to take in the newest main branch first.' : null

// What a change touches, by its files, and whether that needs somebody's eyes. This keeps mistakes
// out, not attackers: code in any part of the app can read what the app can.
import type {ChangedFile, Changes} from './github'

// The first that matches a file names it. The words finish "it changes …".
const AREAS: [RegExp, string][] = [
  [/^\.github\//, 'how checks and deploys run'],
  [/^(src\/)?engine\//, 'the engine, which holds keys and messages'],
  [/^worker\//, 'the server part, which also decides who may approve'],
  [/^(public\/_headers|wrangler\.jsonc|index\.html)$/, 'the security settings'],
  [/^(package\.json|pnpm-.*\.yaml|\.npmrc|\.pnpmfile.*)$/, 'which code by others achat runs'],
  [/^src\/(main\.tsx|app\/(App|SignIn|RecoveryBanner|OldVersionBanner)\.|chat\/(core|engineChat)\.)/, 'signing in, recovery, or how achat starts'],
  [/^src\/(app\/TrustNote|chat\/(trust|lookalike|joining))\./, 'the trust warnings, or who gets keys'],
  [/^public\/.*\.js$|^src\/app\/updates\./, 'the service worker or updates, which can change every page'],
  [/^(AGENTS|CLAUDE)\.md$|^\.claude\//, 'the instructions Claude works by'],
  [/^(scripts\/[^/]+|scripts\/browser\/fixture\.mjs|eslint-rules\/.*|tsconfig[^/]*|[^/]*\.config\.[a-z]+|.*\.testing\.tsx?)$/, 'the tools that check, build and deploy'],
]
const TEST = /\.test\.(tsx?|mjs)$|^scripts\/browser\/.*\.scenario\.mjs$/
const PLAIN = /^(src\/(app|chat|features)\/|src\/styles\.css$|scripts\/browser\/|docs\/|public\/icon|README\.md$)/

const areaOf = ({path, removed, isNew}: ChangedFile): string | null => {
  const [, words] = AREAS.find(([pattern]) => pattern.test(path)) ?? []
  if (words) return words
  if (TEST.test(path) && !isNew && removed > 0) return 'a test that was there, which may check less now'
  return PLAIN.test(path) ? null : 'a part I have no rule for'
}

/** Why somebody should look: the sensitive parts it changes. Empty for a plain change. */
export const sensitiveParts = ({files}: Changes): string[] => {
  const found = new Set(files.map(areaOf))
  return [...AREAS.map(([, words]) => words), 'a test that was there, which may check less now', 'a part I have no rule for'].filter(words => found.has(words))
}

// Not the tests: new features add theirs.
const DECIDES_CHECKS = /^(\.github\/|scripts\/[^/]+$|eslint-rules\/|package\.json$|pnpm-[^/]*\.yaml$|\.npmrc$|\.pnpmfile|tsconfig[^/]*$|[^/]*\.config\.[a-z]+$)/
/** A change to the checks can make them pass, so "checks passed" says nothing about it. */
export const canMergeFromChat = ({files, complete}: Changes): boolean => complete && !files.some(({path}) => DECIDES_CHECKS.test(path))

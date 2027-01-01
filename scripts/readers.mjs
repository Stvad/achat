// Tests that read a file instead of importing it. Vitest doesn't know that they belong to it, so `pnpm quick` runs them when
// it changed. readers.test.mjs notices one that's missing here.
import {execFileSync} from 'node:child_process'

const READERS = [
  [/^public\//, ['manifest', 'service-worker', 'login-orders.fuzz', 'message-notification', 'reaction-notification', 'start', 'missing-text', 'sw-decrypt.fuzz', 'sw-fetch-key.fuzz', 'sw-quiet', 'sw-shell.fuzz', 'sw-words.fuzz'].map(name => `scripts/${name}.test.mjs`)],
  [/^public\/sw/, ['src/app/tapped.test.tsx']],
  [/^public\/_headers$/, ['src/engine/servers.test.ts']],
  [/^public\/sw\/decrypt\.js$/, ['engine-tests/deletedMessage.test.ts', 'engine-tests/readForNotifications.test.ts']],
  [/^public\/sw\/kept\.js$/, ['scripts/kept.test.mjs', 'scripts/kept.fuzz.test.mjs', 'scripts/notification-order.test.mjs']],
  [/^src\/engine\/(renewals|savedSession|soleTab)\.ts$/, ['scripts/login-orders.fuzz.test.mjs']],
  [/^src\/.*\.tsx?$/, ['src/app/forgets.test.ts']],
  [/^src\/.*\.css$/, ['scripts/styles.test.mjs', 'src/app/theme.test.ts']],
  [/^(\.github\/|scripts\/|package\.json$|wrangler\.jsonc$)/, ['scripts/upload.test.mjs', 'scripts/check.test.mjs', 'scripts/browser-touched.test.mjs', 'scripts/engine-offer.test.mjs', 'worker/claude/touched.test.ts']],
  [/^\.github\/(workflows\/(check|deploy)\.yml$|actions\/)/, ['scripts/already-checked.test.mjs']],
  [/^scripts\/browser\//, ['scripts/browser-selection.test.mjs']],
  [/^\.github\/workflows\/fuzz-nightly\.yml$/, ['scripts/test-issues.test.mjs']],
  [/^\.github\/workflows\/browser-round\.yml$/, ['scripts/browser-round.test.mjs']],
  [/^\.github\/workflows\/deploy\.yml$/, ['scripts/rounds.test.mjs']],
  [/^engine\/upstream\.json$/, ['update', 'offer', 'flow', 'chat'].map(name => `scripts/engine-${name}.test.mjs`)],
  [/^(scripts\/cloud-|worker\/claude\/task-prompt\.md$|docs\/asking-claude\.md$)/, ['scripts/cloud-hook.test.mjs', 'scripts/cloud-hook.fuzz.test.mjs']],
  [/^(extensions\/|docs\/writing-extensions\.md$)/, ['src/app/exampleExtensions.test.ts', 'src/features/extensions/together.test.tsx']],
  [/^scripts\/browser\/walk\.mov$/, ['src/features/media/smaller/convert.test.ts']],
  [/^worker\/migrations\//, ['worker/migrations.test.ts', 'worker/claude/proposals.test.ts', 'worker/claude/early.test.ts', 'worker/claude/owed.test.ts']],
  [/^merge\/page\//, ['scripts/merge-device.test.mjs']],
  [/^(merge\/)?wrangler\.jsonc$/, ['merge/host.test.ts', 'src/features/pullRequests/pullCard.test.ts']],
]
export const readersOf = files => [...new Set(READERS.flatMap(([which, tests]) => (files.some(file => which.test(file)) ? tests : [])))]

const git = (...args) => execFileSync('git', args, {encoding: 'utf8'}).split('\n').filter(Boolean)
/** As Vitest's `--changed`: what this branch changes, committed or not. */
export const changedSince = base => [...git('diff', '--name-only', git('merge-base', base, 'HEAD')[0]), ...git('ls-files', '--others', '--exclude-standard')]

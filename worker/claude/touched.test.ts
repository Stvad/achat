// @vitest-environment node
import {readdirSync, readFileSync} from 'node:fs'
import {dirname, join} from 'node:path'
import {expect, it} from 'vitest'
import {approverOf, mayMerge, sensitiveParts, whyNoButton} from './touched'

const change = (path: string) => ({files: [{path, removed: 0, isNew: false, lines: []}], complete: true, isOnPage: true}) as unknown as Parameters<typeof approverOf>[0]
const scripts = readdirSync('scripts').filter(name => /\.(mjs|sh)$/.test(name))
const mergeable = scripts.filter(name => approverOf(change(`scripts/${name}`)))

it('lets the owner’s ✅ merge no script that one it can’t merge has in it', () => {
  for (const name of scripts.filter(other => !mergeable.includes(other) && !other.includes('.test.'))) {
    const imported = [...readFileSync(`scripts/${name}`, 'utf8').matchAll(/from '\.\/([\w.-]+)'/g)].map(([, other]) => other)
    expect([name, imported.filter(other => mergeable.includes(other))]).toEqual([name, []])
  }
})

it('lets it merge none that a workflow runs beside a key', () => {
  const deploy = readFileSync('.github/workflows/deploy.yml', 'utf8')
  const run = [...deploy.matchAll(/scripts\/([\w.-]+\.mjs)/g)].map(([, name]) => name)
  expect(run).toEqual(expect.arrayContaining(['upload.mjs', 'already-checked.mjs']))
  expect(run.filter(name => mergeable.includes(name))).toEqual([])
})

it('lets it merge these scripts, and no others', () => {
  expect(mergeable.sort()).toEqual([
    'check.mjs', 'check.test.mjs', 'browser-test.mjs', 'claude-test.mjs', 'crowd.mjs', 'fuzz.mjs', 'homeserver.mjs', 'local-worker.mjs', 'merge-test.mjs', 'mutate.mjs', 'push-test.mjs', 'quick.mjs', 'tasks.mjs', 'styles.test.mjs', 'service-worker.test.mjs',
    'crowd.test.mjs', 'fuzz.test.mjs', 'homeserver.test.mjs',
  ].sort())
})

// Once our GitHub app may change workflows, nothing but this keeps a ✅ from it. The room isn't encrypted,
// so its homeserver could forge one.
it('lets no ✅ merge how checks and deploys run, the server part, nor what could stand in for the page with the button', () => {
  for (const path of ['.github/workflows/check.yml', '.github/workflows/new.yml', '.github/CODEOWNERS', '.github/actions/a/action.yml', 'merge/door.ts', 'merge/page/page.js', 'merge/new.test.ts', 'merge/a/tsconfig.json',
    'worker/index.ts', 'worker/claude/touched.ts', 'worker/reminders.ts', 'worker/reminders.test.ts', 'worker/migrations/0099_new.sql', 'worker/claude/task-prompt.md', 'shared/markdown.ts',
    'public/sw.js', 'public/sw/words.js', 'public/other.js', 'public/_headers', 'public/_redirects', 'public/merge/page.js', 'public/merge/index.html', 'public/merge/a.svg', 'vite.config.ts']) {
    const changes = change(path)
    const among = {...changes, files: [...change('src/app/dates.ts').files, ...changes.files]}
    expect([path, mayMerge('owner', changes), mayMerge('owner', among), mayMerge('admin', changes)]).toEqual([path, false, false, false])
  }
  for (const path of ['src/app/dates.ts', 'src/app/updates.ts', 'index.html', 'public/icon-192.png', 'public/manifest.webmanifest']) expect([path, mayMerge('admin', change(path))]).toEqual([path, true])
})

it('lets the owner’s passkey merge the rest, but not a workflow yet', () => {
  expect(whyNoButton(change('.github/workflows/check.yml'))).toContain('GitHub')
  for (const path of ['merge/door.ts', 'worker/claude/touched.ts', 'scripts/upload.mjs', 'package.json', 'wrangler.jsonc', 'new/thing']) expect(whyNoButton(change(path))).toBeNull()
  expect(whyNoButton({...change('src/app/dates.ts'), complete: false})).toContain('more files')
  const unseen = {...change('src/app/dates.ts'), isOnPage: false}
  expect([whyNoButton(unseen), mayMerge('owner', unseen)]).toEqual([expect.stringContaining('newest main'), false])
})

it.each(['shared/markdown.ts', 'shared/deeper/new.ts'])('counts what the Worker shares with the app as the server part: %s', path => {
  expect(sensitiveParts(change(path))).toEqual(['the server part, which also decides who may approve'])
})

it('lets it merge nothing that runs in the Worker or in the service worker', () => {
  const [seen, waiting] = [new Set<string>(), ['worker/index.ts', 'public/sw.js']]
  for (let file; (file = waiting.pop());) {
    if (seen.has(file)) continue
    seen.add(file)
    const text = readFileSync(file, 'utf8')
    for (const [, path] of text.matchAll(/(?:from|import) '(\.[^']+)'/g)) waiting.push(`${join(dirname(file), path)}${path.endsWith('.ts') ? '' : '.ts'}`)
    for (const [, paths] of text.matchAll(/importScripts\((.*)\)/g)) waiting.push(...paths.split(', ').map(path => `public${path.slice(1, -1)}`))
  }
  expect([...seen]).toEqual(expect.arrayContaining(['worker/claude/touched.ts', 'merge/door.ts', 'shared/markdown.ts', 'public/sw/words.js']))
  expect([...seen].filter(file => approverOf(change(file)))).toEqual([])
})

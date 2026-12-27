// @vitest-environment node
import {readdirSync, readFileSync} from 'node:fs'
import {dirname, join} from 'node:path'
import {expect, it} from 'vitest'
import {sensitiveParts, whyNoButton, workflowsIn} from './touched'

const change = (path: string) => ({files: [{path, removed: 0, isNew: false, lines: []}], complete: true, isOnPage: true}) as unknown as Parameters<typeof sensitiveParts>[0]
const scripts = readdirSync('scripts').filter(name => /\.(mjs|sh)$/.test(name))
/** Those that are said to only test, so whoever reads such a change needn't think of a key. */
const checks = scripts.filter(name => sensitiveParts(change(`scripts/${name}`))[0].startsWith('the checks themselves'))

it('calls no script a check that another has in it', () => {
  for (const name of scripts.filter(other => !checks.includes(other) && !other.includes('.test.'))) {
    const imported = [...readFileSync(`scripts/${name}`, 'utf8').matchAll(/from '\.\/([\w.-]+)'/g)].map(([, other]) => other)
    expect([name, imported.filter(other => checks.includes(other))]).toEqual([name, []])
  }
})

it('nor one that a workflow runs beside a key', () => {
  const deploy = readFileSync('.github/workflows/deploy.yml', 'utf8')
  const run = [...deploy.matchAll(/scripts\/([\w.-]+\.mjs)/g)].map(([, name]) => name)
  expect(run).toEqual(expect.arrayContaining(['upload.mjs', 'already-checked.mjs']))
  expect(run.filter(name => checks.includes(name))).toEqual([])
})

it('calls these scripts checks, and no others', () => {
  expect(checks.sort()).toEqual([
    'check.mjs', 'check.test.mjs', 'browser-test.mjs', 'claude-test.mjs', 'crowd.mjs', 'fuzz.mjs', 'homeserver.mjs', 'local-worker.mjs', 'merge-test.mjs', 'mutate.mjs', 'push-test.mjs', 'quick.mjs', 'tasks.mjs', 'styles.test.mjs', 'service-worker.test.mjs',
    'crowd.test.mjs', 'fuzz.test.mjs', 'homeserver.test.mjs',
  ].sort())
})

it('lets the button merge everything but the rest of .github, and what nobody can have read', () => {
  for (const path of ['.github/CODEOWNERS', '.github/actions/setup/action.yml', '.github/dependabot.yml', '.github/workflows.yml', '.github/workflows/README.md', '.github/workflows/a/b.yml', '.github/workflows/new\u202elmy.yml', '.github/workflows/a b.yml'])
    for (const files of [change(path).files, [...change('.github/workflows/check.yml').files, ...change(path).files]]) expect([path, whyNoButton({...change(path), files})]).toEqual([path, expect.stringContaining('owner’s computer')])
  for (const path of ['.github/workflows/check.yml', '.github/workflows/new.yaml', 'merge/door.ts', 'worker/claude/touched.ts', 'scripts/upload.mjs', 'package.json', 'wrangler.jsonc', 'new/thing']) expect(whyNoButton(change(path))).toBeNull()
  expect(whyNoButton({...change('src/app/dates.ts'), complete: false})).toContain('more files')
  expect(whyNoButton({...change('src/app/dates.ts'), isOnPage: false})).toContain('newest main')
})

it('names the workflows among the files, each once', () => {
  const files = ['.github/workflows/a.yml', 'src/app/dates.ts', '.github/CODEOWNERS', '.github/workflows/b.yaml', '.github/workflows/a.yml'].flatMap(path => change(path).files)
  expect(workflowsIn(files)).toEqual(['.github/workflows/a.yml', '.github/workflows/b.yaml'])
})

// Or it could merge by itself, where the owner's plain requests do.
it('says for each of these why somebody should look, also among others', () => {
  const plain = change('src/app/dates.ts')
  expect(sensitiveParts(plain)).toEqual([])
  for (const path of ['.github/workflows/check.yml', '.github/workflows/new.yml', '.github/CODEOWNERS', '.github/actions/a/action.yml', 'merge/door.ts', 'merge/page/page.js', 'merge/new.test.ts', 'merge/a/tsconfig.json',
    'worker/index.ts', 'worker/claude/touched.ts', 'worker/reminders.ts', 'worker/reminders.test.ts', 'worker/migrations/0099_new.sql', 'worker/claude/task-prompt.md', 'shared/markdown.ts',
    'public/sw.js', 'public/sw/words.js', 'public/other.js', 'public/_headers', 'public/_redirects', 'public/merge/page.js', 'public/merge/index.html', 'public/merge/a.svg', 'vite.config.ts',
    'src/app/.hidden.ts', 'src/.a/b.css', 'src/app/a/.env', 'eslint-rules/.hidden.js', 'scripts/new.mjs', 'scripts/check.mjs.sh', 'tsconfig.app.json', 'postcss.config.js', '.npmrc', '.pnpmfile.cjs', 'pnpm-lock.yaml'])
    expect([path, sensitiveParts({...plain, files: [...plain.files, ...change(path).files]})]).toEqual([path, [expect.any(String)]])
  for (const unread of [{complete: false}, {isOnPage: false}]) expect(sensitiveParts({...plain, ...unread})).toEqual([expect.any(String)])
})

it.each(['shared/markdown.ts', 'shared/deeper/new.ts'])('counts what the Worker shares with the app as the server part: %s', path => {
  expect(sensitiveParts(change(path))).toEqual(['the server part, which also decides what gets merged'])
})

it('says so for all that runs in the Worker or in the service worker', () => {
  const [seen, waiting] = [new Set<string>(), ['worker/index.ts', 'public/sw.js']]
  for (let file; (file = waiting.pop());) {
    if (seen.has(file)) continue
    seen.add(file)
    const text = readFileSync(file, 'utf8')
    for (const [, path] of text.matchAll(/(?:from|import) '(\.[^']+)'/g)) waiting.push(`${join(dirname(file), path)}${path.endsWith('.ts') ? '' : '.ts'}`)
    for (const [, paths] of text.matchAll(/importScripts\((.*)\)/g)) waiting.push(...paths.split(', ').map(path => `public${path.slice(1, -1)}`))
  }
  expect([...seen]).toEqual(expect.arrayContaining(['worker/claude/touched.ts', 'merge/door.ts', 'shared/markdown.ts', 'public/sw/words.js']))
  expect([...seen].filter(file => !sensitiveParts(change(file)).length)).toEqual([])
})

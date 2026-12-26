// @vitest-environment node
import {readdirSync, readFileSync} from 'node:fs'
import {expect, it} from 'vitest'
import {approverOf, sensitiveParts} from './touched'

const change = (path: string) => ({files: [{path, removed: 0, isNew: false, lines: []}], complete: true}) as unknown as Parameters<typeof approverOf>[0]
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
    'check.mjs', 'check.test.mjs', 'browser-test.mjs', 'claude-test.mjs', 'crowd.mjs', 'fuzz.mjs', 'homeserver.mjs', 'local-worker.mjs', 'mutate.mjs', 'push-test.mjs', 'quick.mjs', 'tasks.mjs', 'styles.test.mjs', 'service-worker.test.mjs',
    'crowd.test.mjs', 'fuzz.test.mjs', 'homeserver.test.mjs',
  ].sort())
})

it.each(['shared/markdown.ts', 'shared/deeper/new.ts'])('counts what the Worker shares with the app as the server part: %s', path => {
  expect(sensitiveParts(change(path))).toEqual(['the server part, which also decides who may approve'])
  expect(approverOf(change(path))).toBe('admin')
})

// @vitest-environment node
import {execFileSync} from 'node:child_process'
import {readFileSync} from 'node:fs'
import {expect, it} from 'vitest'
import {readersOf} from './readers.mjs'

it('knows the tests of a file that they read instead of importing it', () => {
  expect(readersOf(['public/sw.js'])).toEqual(expect.arrayContaining(['scripts/service-worker.test.mjs', 'scripts/sw-shell.fuzz.test.mjs']))
  expect(readersOf(['src/app/App.tsx', 'README.md'])).toEqual([])
  expect(readersOf(['public/sw.js', 'public/sw/words.js']), 'each once').toEqual(readersOf(['public/sw.js']))
})

it('has every test that reads a file of ours by its path', () => {
  const files = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard'], {encoding: 'utf8'}).trim().split('\n')
  const missing = files.filter(file => /\.test\.(tsx?|mjs)$/.test(file)).flatMap(test => {
    const paths = [...readFileSync(test, 'utf8').matchAll(/\b(?:readFileSync|readdirSync|globSync)\(['"`]([\w./-]+)/g)].map(([, path]) => path)
    return [...new Set(paths)].map(path => [test, path])
  }).filter(([test, path]) => !files.some(file => file.startsWith(path) && readersOf([file]).includes(test)))
  expect(missing, 'add them to scripts/readers.mjs, so that `pnpm quick` runs them').toEqual([])
})

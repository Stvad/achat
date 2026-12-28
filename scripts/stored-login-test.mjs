#!/usr/bin/env node
// Whether what one engine has stored survives another one: a login that goes through the old engine, the new one, the
// old one and the new one again (scripts/browser/stored-login.scenario.mjs). Ends with `stored-login: PASS` or `FAIL`.
//   pnpm test:stored-login <old engine-….tar.gz> <new engine-….tar.gz> [chromium|webkit]...
// Both run in the app of this checkout. The engine that was in place is there again afterwards; if this is interrupted,
// `pnpm engine:fetch` puts it back.
import {execFileSync, spawnSync} from 'node:child_process'
import {appendFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {join, resolve} from 'node:path'
import {GENERATED, LOCAL, putInPlace, readArchive, sha256} from './engine-bundle.mjs'

const [old, next, ...browsers] = process.argv.slice(2)
if (!next || ![old, next].every(existsSync)) throw new Error('Name two bundles that exist: the old engine’s and the new one’s.')
const names = {old: sha256(old).slice(0, 16), new: sha256(next).slice(0, 16)}
if (names.old === names.new) throw new Error('Those are the same engine.')

mkdirSync(LOCAL, {recursive: true})
const folder = mkdtempSync(resolve(LOCAL, 'stored-login-'))
const before = join(folder, 'engine-before')

/** achat with that engine. The new one's page says that the old one may still open, as a release does. */
const build = (which, bundle) => {
  putInPlace(names[which], staging => readArchive(bundle).forEach((content, name) => writeFileSync(join(staging, name), content)))
  const out = join(folder, which)
  execFileSync('pnpm', ['exec', 'vite', 'build', '--outDir', out, '--logLevel', 'error'], {stdio: 'inherit'})
  const page = join(out, 'index.html')
  const older = which === 'new' ? `${names.old}=${new Date(Date.now() + 7 * 24 * 60 * 60_000).toISOString().slice(0, 10)}` : ''
  writeFileSync(page, readFileSync(page, 'utf8')
    .replace(/(<meta name="engine" content=")[^"]*/, `$1${names[which]}`)
    .replace(/(<meta name="older-engines" content=")[^"]*/, `$1${older}`))
}

let [isBack, passed] = [false, false]
try {
  if (existsSync(GENERATED)) cpSync(GENERATED, before, {recursive: true})
  try {
    build('old', old)
    build('new', next)
  } finally {
    if (existsSync(before)) putInPlace(readFileSync(join(before, '.bundle'), 'utf8'), staging => cpSync(before, staging, {recursive: true}))
  }
  isBack = true
  const {status} = spawnSync('node', ['scripts/browser-test.mjs', ...browsers, '--only', 'stored-login'], {stdio: 'inherit', env: {...process.env, STORED_LOGIN: folder}})
  passed = status === 0
  // For engine-update.yml, which otherwise couldn't tell a test that failed from one that never ran to its end.
  if (process.env.GITHUB_OUTPUT && status !== null) appendFileSync(process.env.GITHUB_OUTPUT, `ended=${passed ? 'passed' : 'failed'}\n`)
} finally {
  if (isBack) rmSync(folder, {recursive: true, force: true})
  else console.error(`stored-login: the engine that was in place before is in ${before}`)
  console.log(`stored-login: ${passed ? 'PASS' : 'FAIL'}`)
}
process.exitCode = passed ? 0 : 1

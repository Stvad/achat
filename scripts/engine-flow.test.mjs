// @vitest-environment node
// The daily update from one night to the next, with the real scripts and real repositories. Only GitHub is made up.
import {execFileSync, spawnSync} from 'node:child_process'
import {chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {dirname, join, resolve} from 'node:path'
import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {archiveOf, entriesOf, entry, FILES} from './engine-bundle.testing.mjs'

vi.setConfig({testTimeout: 30_000, hookTimeout: 30_000}) // many small programs, on a busy machine
const SCRIPTS = resolve('scripts')
/** Answers from a file, and writes down what it's asked to do. */
const GH = `#!/usr/bin/env node
const {appendFileSync, readFileSync} = require('node:fs')
const args = process.argv.slice(2).join(' ')
const read = name => readFileSync(process.env.FAKE + '/' + name, 'utf8')
if (args.includes('/pulls?')) console.log(JSON.stringify(JSON.parse(read('pulls')).filter(({state}) => state === 'open' || args.includes('state=all'))))
else if (args.includes('/releases?')) console.log(read('releases'))
else if (read('refuses') && args.includes(read('refuses'))) process.exit(1)
else appendFileSync(process.env.FAKE + '/did', JSON.stringify({args, input: args.includes('--input -') ? JSON.parse(readFileSync(0, 'utf8')) : null}) + '\\n')
`
let home
const at = (...path) => join(home, ...path)
const git = (where, ...args) => execFileSync('git', ['-C', at(where), '-c', 'user.name=somebody', '-c', 'user.email=somebody@localhost', ...args], {encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe']}).trim()
const write = (where, files) => {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(at(where, path)), {recursive: true})
    writeFileSync(at(where, path), text)
  }
}
const commit = (where, files) => {
  write(where, files)
  git(where, 'add', '--all')
  git(where, 'commit', '--quiet', '-m', 'x')
  return git(where, 'rev-parse', 'HEAD')
}
const lines = (...changed) => `${Array.from({length: 30}, (_, i) => changed.find(([line]) => line === i)?.[1] ?? `line ${i}`).join('\n')}\n`
const CODE = 'crates/sable-wasm/src/lib.rs'
const PATCH = 'engine/patches/0001-ours.patch'
const LOCK = '[[package]]\nname = "sable-search-worker"\nversion = "0.1.0"\n\n[[package]]\nname = "sable-wasm"\nversion = "0.1.0"\ndependencies = [\n "wasm-bindgen",\n]\n\n'

const env = () => ({...process.env, PATH: `${at('bin')}:${process.env.PATH}`, FAKE: at(''), RUNNER_TEMP: at('temp'), GITHUB_RUN_ID: '1', GITHUB_OUTPUT: at('output'), GIT_CONFIG_GLOBAL: '/dev/null'})
const run = (script, ...args) => {
  const {status, stdout, stderr} = spawnSync(process.execPath, [join(SCRIPTS, script), ...args], {cwd: at('work'), encoding: 'utf8', env: env()})
  return {status, said: stdout + stderr}
}
/** Each job starts from a new checkout of main. */
const look = () => {
  rmSync(at('work'), {recursive: true, force: true})
  git('', 'clone', '--quiet', '--branch', 'main', 'origin', 'work')
  const {status, said} = run('engine-update.mjs', '--offered')
  expect(status, said).toBe(0)
  return JSON.parse(readFileSync(at('work/.local/engine/update/plan.json'), 'utf8'))
}
const bundle = (files, ...more) => archiveOf([...entriesOf({...FILES, ...files}), ...more])
const offer = (built = bundle()) => {
  rmSync(at('built'), {recursive: true, force: true})
  if (built) write('built', {'engine.tar.gz': built})
  return run('engine-offer.mjs', 'offer', at('built'))
}
const did = () => (existsSync(at('did')) ? readFileSync(at('did'), 'utf8').trim().split('\n').map(line => JSON.parse(line)) : [])
const pulls = (...all) => writeFileSync(at('pulls'), JSON.stringify(all.map(pull => ({number: 7, state: 'open', draft: true, merged_at: null, head: {sha: branch()}, ...pull}))))
const branch = () => git('origin', 'rev-parse', 'engine-update')
const inBranch = path => git('origin', 'show', `engine-update:${path}`)
/** What somebody pushes to the branch. */
const push = (files, ...options) => {
  git('', 'clone', '--quiet', '--branch', 'engine-update', 'origin', 'theirs')
  write('theirs', files)
  git('theirs', 'add', '--all')
  git('theirs', 'commit', '--quiet', '-m', 'A repair', ...options)
  git('theirs', 'push', '--quiet', '--force', 'origin', 'engine-update')
}
const firstNight = () => {
  look()
  expect(offer()).toMatchObject({status: 0})
  pulls({})
}

let before
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'engine-flow-'))
  for (const where of ['sable', 'library', 'ours']) {
    mkdirSync(at(where))
    git(where, 'init', '--quiet', '--initial-branch', 'main')
  }
  write('', {'bin/gh': GH, pulls: '[]', releases: '[]', refuses: '', 'temp/x': ''})
  chmodSync(at('bin/gh'), 0o755)
  const upstream = JSON.parse(readFileSync('engine/upstream.json', 'utf8'))
  const library = commit('library', {'crates/x/src/lib.rs': 'x'})
  const from = commit('sable', {
    [CODE]: lines(), 'crates/sable-wasm/Cargo.toml': '[package]\nname = "sable-wasm"\n', 'crates/worker/Cargo.toml': '[package]\nedition = "2024"\nname = "sable-search-worker"\n',
    'src/generated/protocol.ts': FILES['protocol.ts'], 'rust-toolchain.toml': `channel = "${upstream.rust}"\n`,
    'Cargo.toml': `matrix-sdk = { git = "${at('library')}", rev = "${library}" }\n`, 'Cargo.lock': LOCK + `[[package]]\nname = "wasm-bindgen"\nversion = "${upstream.tools['wasm-bindgen'].version}"\nsource = "registry"\n`,
    '.mise/mise.lock': `[[tools."github:WebAssembly/binaryen"]]\nversion = "${upstream.tools.binaryen.version}"\n`,
  })
  write('sable', {[CODE]: lines([3, 'ours'])})
  const patch = `${git('sable', 'diff')}\n`
  git('sable', 'checkout', '--quiet', '.')
  commit('ours', {
    'engine/upstream.json': JSON.stringify({...upstream, repository: at('sable'), commit: from, library: {repository: at('library'), commit: library}}),
    [PATCH]: patch, 'engine/lock.json': JSON.stringify({hash: 'live', sha256: 'x', older: {before: '2027-01-01'}}), 'scripts/engine-build.mjs': '', '.gitignore': '.local\n',
  })
  git('', 'clone', '--quiet', '--bare', 'ours', 'origin')
  before = commit('sable', {[CODE]: lines([25, 'theirs'])})
})
afterEach(() => rmSync(home, {recursive: true, force: true}))

it('offers what’s new as a draft, with the live engine allowed for ten more days', () => {
  expect(look().state).toBe('build')
  expect(offer().said).toContain('opened a pull request, with a new engine')
  expect(JSON.parse(inBranch('engine/upstream.json')).commit).toBe(before)
  const {hash, older} = JSON.parse(inBranch('engine/lock.json'))
  expect(older).toEqual({before: '2027-01-01', live: new Date(Date.now() + 10 * 24 * 60 * 60_000).toISOString().slice(0, 10)})
  expect(did().map(({args}) => args.split(' ').slice(0, 5).join(' '))).toEqual([`release create engine-${hash} .local/engine/update/engine-${hash}.tar.gz --repo`, 'api --silent --method POST repos/Stvad/achat/pulls'])
  expect(did()[1].input).toMatchObject({head: 'engine-update', base: 'main', draft: true, body: expect.stringMatching(/^\*\*The owner has to agree before this goes live:\*\*\n\n- No test yet/)})
})

it('does nothing the next night if nothing is new, and makes it anew if something is', () => {
  firstNight()
  const first = branch()
  expect(look().state).toBe('nothing')
  const newer = commit('sable', {[CODE]: lines([26, 'theirs'])})
  expect(look().state).toBe('build')
  expect(offer(bundle({'sable_wasm.js': 'another'}))).toMatchObject({status: 0})
  expect(did().at(-1)).toMatchObject({args: 'api --silent --method PATCH repos/Stvad/achat/pulls/7 --input -'})
  expect(JSON.parse(inBranch('engine/upstream.json')).commit).toBe(newer)
  expect(git('origin', 'rev-parse', 'engine-update~1')).toBe(git('origin', 'rev-parse', `${first}~1`))
})

it('does it again when the text couldn’t be written, so that no old text stays on a new engine', () => {
  firstNight()
  const first = branch()
  commit('sable', {[CODE]: lines([26, 'theirs'])})
  look()
  writeFileSync(at('refuses'), 'PATCH')
  expect(offer().status).toBe(1)
  expect(branch()).toBe(first)
  expect(look().state).toBe('build')
})

it('leaves one alone that’s ready, also when that happened while it built', () => {
  firstNight()
  const first = branch()
  commit('sable', {[CODE]: lines([26, 'theirs'])})
  look()
  pulls({draft: false})
  const count = did().length
  expect(offer().said).toContain('isn’t a draft any more')
  expect([branch(), did().length]).toEqual([first, count])
  expect(look().state).toBe('nothing')
})

it('says which patch no longer fits, and builds what somebody made of it, on top of their commit', () => {
  commit('sable', {[CODE]: lines([3, 'theirs'])})
  expect(look().state).toBe('conflict')
  expect(run('engine-update.mjs').said).toMatch(/0001-ours\.patch: DOESN’T FIT ANY MORE, in `crates\/sable-wasm\/src\/lib\.rs`/)
  expect(offer(null).said).toContain('without an engine')
  expect(did()[0].input.body).toMatch(/^\*\*Not ready\.\*\* Our patch `0001-ours\.patch` no longer fits/)
  pulls({})
  // Amended, which leaves the workflow as the author.
  push({[PATCH]: inBranch(PATCH).replace('line 3', 'theirs').concat('\n')}, '--amend')
  const repair = branch()
  commit('sable', {[CODE]: lines([3, 'theirs'], [28, 'newer'])})
  expect(look()).toMatchObject({state: 'build', byHand: [PATCH, 'engine/upstream.json']})
  expect(offer()).toMatchObject({status: 0})
  expect(git('origin', 'rev-parse', 'engine-update~1')).toBe(repair)
  expect(look().state).toBe('nothing')
})

it('keeps somebody’s commits when there’s no pull request, but not a branch that was merged', () => {
  firstNight()
  push({'src/x.ts': 'x'})
  pulls({state: 'closed'})
  expect(look()).toMatchObject({state: 'build', byHand: ['engine/upstream.json', 'src/x.ts']})
  pulls({state: 'closed', merged_at: '2026-12-28T00:00:00Z'})
  expect(look()).toMatchObject({state: 'build', byHand: null})
})

it('never replaces what somebody pushed while it built', () => {
  firstNight()
  commit('sable', {[CODE]: lines([26, 'theirs'])})
  look()
  push({'src/x.ts': 'x'})
  const theirs = branch()
  expect(offer().status).toBe(1)
  expect(branch()).toBe(theirs)
})

it('refuses a bundle with something else in it than the sources have', () => {
  look()
  const refuses = (built, why) => expect(offer(built)).toMatchObject({status: 1, said: expect.stringContaining(why)})
  refuses(bundle({'protocol.ts': 'the types, and more'}), 'protocol.ts isn’t the one')
  refuses(bundle({}, entry('x.test.ts', 'x')), 'it has "x.test.ts"')
  expect(did()).toEqual([])
})

it('expects the types that our patches make', () => {
  write('sable', {[CODE]: lines([3, 'ours'], [25, 'theirs']), 'src/generated/protocol.ts': 'with ours'})
  const patch = `${git('sable', 'diff', before)}\n`
  git('sable', 'checkout', '--quiet', '.')
  commit('ours', {[PATCH]: patch})
  git('ours', 'push', '--quiet', at('origin'), 'main')
  look()
  expect(offer().said).toContain('protocol.ts isn’t the one')
  expect(offer(bundle({'protocol.ts': 'with ours'}))).toMatchObject({status: 0})
})

it('looks at crates wherever they are', () => {
  commit('sable', {'crates/worker/build.rs': 'x'})
  expect(look().core.running).toEqual(['crates/worker/build.rs'])
})

it('says when Sable went back', () => {
  firstNight()
  git('sable', 'checkout', '--quiet', '--orphan', 'other')
  commit('sable', {[CODE]: lines([27, 'other'])})
  git('sable', 'branch', '--force', 'main')
  expect(look().isBackwards).toBe(true)
})

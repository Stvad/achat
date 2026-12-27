import {spawnSync} from 'node:child_process'
import {chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {afterEach, beforeEach, expect, test} from 'vitest'
import {cachedArchive, currentLock, readArchive, sha256, withOlder} from './engine-bundle.mjs'
import {archiveOf, entriesOf, entry, FILES} from './engine-bundle.testing.mjs'

let root
const at = (...path) => join(root, ...path)
const script = join(process.cwd(), 'scripts/engine-fetch.mjs')
const fetchEngine = (...args) => spawnSync(process.execPath, [script, ...args], {cwd: root, encoding: 'utf8', env: {...process.env, PATH: `${at('bin')}:${process.env.PATH}`}})
const engine = () => readFileSync(at('src/engine/generated/sable_wasm.js'), 'utf8')

/** Stands in for GitHub's CLI, which in a cloud session can only do `gh api`: it names the release's file, then gives it. */
const publish = archive => {
  writeFileSync(at('bin/gh'), `#!/bin/sh
hash=$(cat '${at('hash')}')
case "$*" in
  "api repos/Stvad/achat/releases/tags/engine-$hash") echo '{"assets": [{"name": "other.txt", "url": "https://x.example/1"}, {"name": "engine-'$hash'.tar.gz", "url": "https://x.example/2"}]}';;
  "api -H Accept: application/octet-stream https://x.example/2") cat '${archive}';;
  *) echo "gh: not in a cloud session: $*" >&2; exit 1;;
esac
`)
  chmodSync(at('bin/gh'), 0o755)
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'achat-engine-'))
  for (const dir of ['bin', 'engine/patches', 'scripts']) mkdirSync(at(dir), {recursive: true})
  writeFileSync(at('engine/upstream.json'), '{}')
  writeFileSync(at('scripts/engine-build.mjs'), '')
  writeFileSync(at('archive.tar.gz'), archiveOf(entriesOf(FILES)))
  const hash = /now describe (\w+)/.exec(fetchEngine().stderr)[1]
  writeFileSync(at('hash'), hash)
  writeFileSync(at('engine/lock.json'), JSON.stringify({hash, sha256: sha256(at('archive.tar.gz'))}))
  publish(at('archive.tar.gz'))
})
afterEach(() => rmSync(root, {recursive: true, force: true}))

test('downloads the locked engine once, then is silent and needs no network', () => {
  expect(fetchEngine().stdout).toContain('from its release')
  expect(engine()).toBe('the engine')

  rmSync(at('bin/gh'))
  expect(fetchEngine()).toMatchObject({status: 0, stdout: '', stderr: ''})

  rmSync(at('src/engine/generated'), {recursive: true})
  expect(fetchEngine().stdout).toContain('from the local cache')
  expect(engine()).toBe('the engine')
})

test('replaces a bundle that isn’t the locked one', () => {
  mkdirSync(at('src/engine/generated'), {recursive: true})
  writeFileSync(at('src/engine/generated/.bundle'), 'dev')
  fetchEngine()
  expect(engine()).toBe('the engine')
})

test('undoes an edit when forced to, as a deploy does', () => {
  fetchEngine()
  writeFileSync(at('src/engine/generated/sable_wasm.js'), 'edited')
  fetchEngine('--force')
  expect(engine()).toBe('the engine')
})

test('downloads again when the cached bundle is damaged', () => {
  fetchEngine()
  writeFileSync(at(cachedArchive(readFileSync(at('hash'), 'utf8'))), 'half a file')
  rmSync(at('src/engine/generated'), {recursive: true})
  expect(fetchEngine().stdout).toContain('from its release')
  expect(engine()).toBe('the engine')
})

test('refuses a download that doesn’t match the lock, and leaves nothing behind', () => {
  copyFileSync(at('archive.tar.gz'), at('tampered.tar.gz'))
  writeFileSync(at('tampered.tar.gz'), 'x', {flag: 'a'})
  publish(at('tampered.tar.gz'))
  expect(fetchEngine()).toMatchObject({status: 1, stderr: expect.stringContaining('Not using it')})
  expect(existsSync(at('src/engine/generated'))).toBe(false)

  publish(at('archive.tar.gz'))
  expect(fetchEngine().status).toBe(0)
})

test('reads what a bundle has', () => {
  expect(Object.fromEntries([...readArchive(at('archive.tar.gz'))].map(([name, content]) => [name, content.toString()]))).toEqual(FILES)
})

const all = entriesOf(FILES)
test.each([
  ['a test', [...all, entry('x.test.ts', 'x')], 'it has "x.test.ts"'],
  ['a file in a folder', [...all.slice(1), entry('LICENSE', 'x', {prefix: '../..'})], 'it has "../../LICENSE"'],
  ['a file outside', [...all, entry('../protocol.ts', 'x')], 'it has "../protocol.ts"'],
  ['a file twice', [...all, entry('protocol.ts', 'x')], 'it has "protocol.ts" twice'],
  ['a link', [...all.slice(1), entry('LICENSE', '', {type: '2'})], 'LICENSE isn’t a plain file'],
  ['a longer name for the next one', [entry('LICENSE', 'x.test.ts', {type: 'L'}), ...all], 'LICENSE isn’t a plain file'],
  ['one file less', all.slice(1), 'it has no LICENSE'],
])('refuses a bundle with %s', (_, entries, why) => {
  writeFileSync(at('odd.tar.gz'), archiveOf(entries))
  expect(() => readArchive(at('odd.tar.gz'))).toThrow(why)
})

test('refuses a bundle that goes on after its end, or stops before it', () => {
  writeFileSync(at('odd.tar.gz'), archiveOf(all, Buffer.concat([Buffer.alloc(1024), entry('x.test.ts', 'x')])))
  expect(() => readArchive(at('odd.tar.gz'))).toThrow('after its end')
  writeFileSync(at('odd.tar.gz'), archiveOf([Buffer.concat(all).subarray(0, -512)], Buffer.alloc(0)))
  expect(() => readArchive(at('odd.tar.gz'))).toThrow('isn’t all there')
})

test('puts nothing in place of a bundle that has something else in it, even if it’s the locked one', () => {
  const [archive, hash] = [at('odd.tar.gz'), readFileSync(at('hash'), 'utf8')]
  writeFileSync(archive, archiveOf([...all, entry('x.test.ts', 'x')]))
  writeFileSync(at('engine/lock.json'), JSON.stringify({hash, sha256: sha256(archive)}))
  publish(archive)
  expect(fetchEngine()).toMatchObject({status: 1, stderr: expect.stringContaining('it has "x.test.ts"')})
  expect(existsSync(at('src/engine/generated'))).toBe(false)
})

test.each(['engine/patches', 'engine/patches/matrix-rust-sdk'])('refuses a lock made before a patch in %s', dir => {
  mkdirSync(at(dir), {recursive: true})
  writeFileSync(at(dir, '0001-change.patch'), 'a change')
  expect(fetchEngine()).toMatchObject({status: 1, stderr: expect.stringContaining('pnpm engine:build')})
})

// Here, not only when it's fetched: that does nothing where the engine is in place already.
test('a new engine lists the live one with a day of its own, once, and the ones before with theirs', () => {
  const now = Date.parse('2027-01-01T12:00Z')
  const live = {hash: 'b', older: {a: '2026-12-31'}}
  const next = withOlder({hash: 'c', sha256: 's'}, live, now)
  expect(next).toEqual({hash: 'c', sha256: 's', older: {a: '2026-12-31', b: '2027-01-11'}})
  expect(withOlder(next, live, now + 1e9), 'published again').toBe(next)
  expect(withOlder(live, live, now)).toBe(live)
})

test('the locked engine is the one that this checkout describes, and it knows the ones before', () => {
  const {hash, older} = currentLock()
  expect(older, 'run `pnpm engine:publish`, which notes them, and commit engine/lock.json').toBeTypeOf('object')
  expect(Object.keys(older)).not.toContain(hash)
  for (const [name, until] of Object.entries(older)) expect([name, until]).toEqual([expect.stringMatching(/^[0-9a-f]{16}$/), expect.stringMatching(/^\d{4}-\d\d-\d\d$/)])
})

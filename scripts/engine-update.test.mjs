// @vitest-environment node
import {execFileSync} from 'node:child_process'
import {mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {dirname, join} from 'node:path'
import {afterEach, beforeEach, describe, expect, it} from 'vitest'
import {comparePackages, findRunning, findStores, findVersions, movePatches, readPackages, readPins, TYPES, TYPES_PATCH} from './engine-update.mjs'

const before = JSON.parse(readFileSync('engine/upstream.json', 'utf8'))
const [COMMIT, LIBRARY] = ['a'.repeat(40), 'b'.repeat(40)]
const SHA = 'c'.repeat(64)
const {'wasm-bindgen': {version: BINDGEN}, binaryen: {version: BINARYEN}} = before.tools

/** Of Sable's files, the lines that count. */
const sable = ({library = LIBRARY, from = before.library.repository, rust = before.rust, bindgen = BINDGEN, binaryen = BINARYEN, tools = ''} = {}) => ({
  manifest: `[workspace.dependencies]\nmatrix-sdk-common = { version = "0.21.0", git = "${from}", rev = "${library}" }\nmatrix-sdk = { version = "0.21.0", default-features = false, git = "${from}", rev = "${library}", features = [\n  "e2e-encryption",\n] }\n`,
  lock: `[[package]]\nname = "wasm-bindgen"\nversion = "${bindgen}"\nsource = "registry+https://github.com/rust-lang/crates.io-index"\n\n[[package]]\nname = "wasm-bindgen-futures"\nversion = "0.4.50"\n`,
  toolchain: `[toolchain]\nchannel = "${rust}"\ncomponents = ["rustfmt"]\n`,
  tools: `[[tools."github:WebAssembly/binaryen"]]\nversion = "${binaryen}"\nbackend = "github:WebAssembly/binaryen"\n\n${tools}`,
})
const locked = (name, version, platform, sha = SHA) => `[tools."github:x/${name}"."platforms.${platform}"]\nchecksum = "sha256:${sha}"\nurl = "${before.tools[name].url.replaceAll(before.tools[name].version, version)}"\n\n`

describe('what Sable uses', () => {
  it('takes its commit, and the library that it names', () => {
    expect(readPins(before, COMMIT, sable({rust: '1.101.0'}))).toEqual({...before, commit: COMMIT, library: {...before.library, commit: LIBRARY}, rust: '1.101.0'})
  })

  it('takes a new tool with the checksum that Sable has for Apple silicon', () => {
    const tools = locked('wasm-bindgen', '0.2.200', 'linux-x64', 'd'.repeat(64)) + locked('wasm-bindgen', '0.2.200', 'macos-arm64')
    expect(readPins(before, COMMIT, sable({bindgen: '0.2.200', tools})).tools['wasm-bindgen'])
      .toEqual({version: '0.2.200', url: before.tools['wasm-bindgen'].url.replaceAll(BINDGEN, '0.2.200'), sha256: SHA})
  })

  it('stops instead of guessing', () => {
    const stops = (given, why) => expect(() => readPins(before, COMMIT, sable(given))).toThrow(why)
    stops({from: 'https://example.org/matrix-rust-sdk'}, 'another place')
    stops({bindgen: '0.2.200', tools: locked('wasm-bindgen', '0.2.200', 'linux-x64')}, 'no checksum of wasm-bindgen')
    stops({bindgen: '0.2.200', tools: locked('wasm-bindgen', '0.2.199', 'macos-arm64')}, 'no checksum of wasm-bindgen')
    stops({rust: 'stable'}, 'no Rust version')
    const {manifest, ...rest} = sable()
    expect(() => readPins(before, COMMIT, {...rest, manifest: manifest.replace(LIBRARY, 'd'.repeat(40))})).toThrow('2 matrix-rust-sdks')
  })
})

describe('what somebody has to know', () => {
  const [CRATES, GIT, SDK] = ['registry+https://github.com/rust-lang/crates.io-index', 'git+https://git.sable.moe/x?rev=1#1', 'https://git.sable.moe/sdk']
  const lock = (...packages) => `version = 4\n\n${packages.map(({name, version = '1.0.0', source, checksum, needs = []}) => `[[package]]\nname = "${name}"\nversion = "${version}"\n${
    source ? `source = "${source}"\n` : ''}${checksum ? `checksum = "${checksum}"\n` : ''}${needs.length ? `dependencies = [\n${needs.map(need => ` "${need}",\n`).join('')}]\n` : ''}`).join('\n')}`
  const root = (...needs) => ({name: 'root', needs})

  it('takes from a lock what the engine is made of, and nothing else', () => {
    const packages = readPackages(lock(root('a', 'b 2.0.0'), {name: 'a', needs: ['root', 'c']}, {name: 'b'}, {name: 'b', version: '2.0.0', source: CRATES, checksum: 'x'}, {name: 'c'}, {name: 'other'}), ['root'])
    expect(packages.map(({name, version}) => `${name} ${version}`)).toEqual(['root 1.0.0', 'a 1.0.0', 'c 1.0.0', 'b 2.0.0'])
    expect(packages[3]).toMatchObject({source: CRATES, checksum: 'x'})
    expect(() => readPackages(lock(root('gone')), ['root'])).toThrow('has no gone')
  })

  const serde = {name: 'serde', source: CRATES, checksum: 'x'}
  it.each([
    ['nothing', serde, serde, []],
    ['a new one', undefined, serde, ['new']],
    ['a new version', serde, {...serde, version: '1.1.0', checksum: 'y'}, ['version']],
    ['the same version with another content', serde, {...serde, checksum: 'y'}, ['content']],
    ['another place', serde, {...serde, source: GIT}, ['moved']],
    ['a copy in Sable’s own repository', serde, {name: 'serde'}, ['moved']],
    ['another commit', {name: 'x', source: GIT}, {name: 'x', source: GIT.replaceAll('1', '2')}, ['commit']],
    ['a new one from a repository', undefined, {name: 'x', source: GIT}, ['new']],
    // These two are compared themselves.
    ['a crate of Sable’s own', undefined, {name: 'x'}, []],
    ['another commit of the library', {name: 'x', source: `git+${SDK}?rev=1#1`}, {name: 'x', source: `git+${SDK}?rev=2#2`}, []],
  ])('tells packages that changed: %s', (_, old, now, hows) => {
    const read = each => (each ? readPackages(lock(root(each.name), each), [each.name]) : [])
    expect(comparePackages(read(old), read(now), SDK).map(({how}) => how)).toEqual(hows)
  })

  it('tells which of two versions moved, and names both commits of one from a repository', () => {
    const [two, moved] = [{name: 'serde', version: '2.0.0', source: CRATES}, {name: 'serde', version: '1.0.0', source: GIT}]
    expect(comparePackages([{name: 'serde', version: '1.0.0', source: CRATES}, two], [moved, two], SDK)).toEqual([{name: 'serde', version: '1.0.0', place: 'git+https://git.sable.moe/x', how: 'moved'}])
    expect(comparePackages([moved], [{...moved, source: GIT.replaceAll('1', '2')}], SDK)[0]).toMatchObject({from: '1', to: '2'})
  })

  it('knows what runs while it’s built', () => {
    expect(findRunning(['crates/x/build.rs', 'build.rs', '.cargo/config.toml', 'crates/x/src/rebuild.rs', 'crates/x/src/lib.rs'])).toEqual(['crates/x/build.rs', 'build.rs', '.cargo/config.toml'])
  })

  it('knows the files that store something', () => {
    const stores = ['crates/matrix-sdk-indexeddb/src/crypto_store/migrations/v105_to_v107.rs', 'crates/matrix-sdk-crypto/src/olm/account.rs', 'crates/matrix-sdk-base/src/store/mod.rs', 'crates/sable-core/src/store_encryption.rs', 'crates/sable-wasm/src/session_store.rs', 'crates/matrix-sdk-base/src/room/migration.rs', 'crates/matrix-sdk-base/src/room/room_info.rs', 'crates/sable-core/src/session.rs']
    expect(findStores([...stores, 'crates/sable-core/src/rooms.rs', 'crates/matrix-sdk-crypto/src/olm/tests.rs', 'crates/matrix-sdk-indexeddb/changelog.d/1.md', 'src/lib/settings/migrations.ts'])).toEqual(stores)
  })

  it('finds a changed number of what’s stored, wherever it is', () => {
    const diff = path => `diff --git a/${path} b/${path}\n--- a/${path}\n+++ b/${path}\n@@ -55 +55 @@\n`
    expect(findVersions(`${diff('crates/a/src/lib.rs')}-const CURRENT_DB_VERSION: u32 = 16;\n+pub(crate) const CURRENT_DB_VERSION: u32 = 17;\n+    pub const VERSION: Version = Version::V11;\n${
      diff('crates/a/src/moved.rs')}-const SCHEMA: i64 = 2;\n+const SCHEMA: i64 = 2;\n+const PAGE_SIZE: u16 = 50;\n${diff('crates/a/src/tests/x.rs')}+const VERSION: u8 = 1;\n`)).toEqual([
      {path: 'crates/a/src/lib.rs', name: 'CURRENT_DB_VERSION', from: '16', to: '17'}, {path: 'crates/a/src/lib.rs', name: 'VERSION', from: null, to: 'Version::V11'},
    ])
  })
})

describe('moving our patches', () => {
  let repository
  const git = (...args) => execFileSync('git', ['-c', 'user.name=x', '-c', 'user.email=x@localhost', ...args], {cwd: repository, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe']})
  const lines = (...changed) => `${Array.from({length: 30}, (_, i) => changed.find(([at]) => at === i)?.[1] ?? `line ${i}`).join('\n')}\n`
  const commit = files => {
    for (const [path, text] of Object.entries(files)) {
      mkdirSync(dirname(join(repository, path)), {recursive: true})
      writeFileSync(join(repository, path), text)
    }
    git('add', '--all')
    git('commit', '--quiet', '--allow-empty', '-m', 'x')
    return git('rev-parse', 'HEAD').trim()
  }
  /** Our patches as commits after `from`, one after the other. */
  const patchesAfter = (from, ...all) => all.map((files, i) => {
    const old = git('rev-parse', 'HEAD').trim()
    commit(files)
    return {path: `engine/patches/000${i + 1}-x.patch`, text: `Why it’s there.\n\n${git('diff', old, 'HEAD')}`}
  })
  const move = (from, to, patches) => movePatches(join(repository, '.git'), from, to, patches)
  const fileIn = (tree, path) => git('show', `${tree}:${path}`)

  beforeEach(() => {
    repository = mkdtempSync(join(tmpdir(), 'engine-update-'))
    git('init', '--quiet')
  })
  afterEach(() => rmSync(repository, {recursive: true, force: true}))

  it('keeps one that fits exactly as it is', () => {
    const from = commit({a: lines(), b: 'b\n'})
    const patches = patchesAfter(from, {a: lines([3, 'ours'])})
    git('checkout', '--quiet', from)
    const to = commit({a: lines([25, 'theirs'])})
    const moved = move(from, to, patches)
    expect(moved.patches).toEqual([{...patches[0], outcome: 'fits'}])
    expect(fileIn(moved.tree, 'a')).toBe(lines([3, 'ours'], [25, 'theirs']))
  })

  it('merges one whose surroundings changed, on top of the one before, and keeps its words', () => {
    const from = commit({a: lines()})
    const patches = patchesAfter(from, {a: lines([3, 'ours'])}, {a: lines([3, 'ours'], [10, 'ours too'])})
    git('checkout', '--quiet', from)
    const to = commit({a: lines([8, 'theirs'])})
    const moved = move(from, to, patches)
    expect(moved.patches.map(({outcome}) => outcome)).toEqual(['fits', 'merged'])
    expect(moved.patches[1].text).toMatch(/^Why it’s there\.\n\ndiff --git /)
    expect(fileIn(moved.tree, 'a')).toBe(lines([3, 'ours'], [8, 'theirs'], [10, 'ours too']))
    // What came out is a patch that fits.
    expect(move(to, to, moved.patches).patches.map(({outcome}) => outcome)).toEqual(['fits', 'fits'])
  })

  it('says which one no longer fits, and where, and tries none after it', () => {
    const from = commit({a: lines(), b: lines()})
    const patches = patchesAfter(from, {b: lines([1, 'ours'])}, {a: lines([3, 'ours'])}, {b: lines([1, 'ours'], [20, 'ours'])})
    git('checkout', '--quiet', from)
    const to = commit({a: lines([3, 'theirs'])})
    expect(move(from, to, patches).patches).toEqual([{...patches[0], outcome: 'fits'}, {...patches[1], outcome: 'conflict', files: ['a'], said: expect.stringContaining('with conflicts')}])
  })

  it('drops one that they have themselves by now', () => {
    const from = commit({a: lines()})
    const patches = patchesAfter(from, {a: lines([3, 'ours'])}, {a: lines([3, 'ours'], [20, 'ours too'])})
    git('checkout', '--quiet', from)
    const to = commit({a: lines([3, 'ours'])})
    expect(move(from, to, patches).patches).toEqual([{...patches[0], outcome: 'taken'}, {...patches[1], outcome: 'fits'}])
  })

  it('never merges the generated types', () => {
    const from = commit({a: lines(), [TYPES]: lines()})
    const patches = patchesAfter(from, {a: lines([3, 'ours']), [TYPES]: lines([3, 'ours'])})
    git('checkout', '--quiet', from)
    const to = commit({[TYPES]: lines([4, 'theirs'])})
    const moved = move(from, to, [...patches, {path: TYPES_PATCH, text: patches[0].text}])
    expect(moved.patches.map(({path, outcome}) => [path, outcome])).toEqual([[patches[0].path, 'types']])
    expect(moved.patches[0].text).not.toContain(TYPES)
    expect(fileIn(moved.tree, TYPES)).toBe(lines([4, 'theirs']))
  })
})

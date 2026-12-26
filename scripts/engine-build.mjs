#!/usr/bin/env node
// Builds the engine from engine/upstream.json and engine/patches, on an Apple silicon Mac.
// Everything it needs is downloaded into .local/engine/, except LLVM. See engine/README.md.
//
//   pnpm engine:build         an optimised bundle, cached and recorded in engine/lock.json
//   pnpm engine:build --dev   a quick unoptimised build of .local/engine/source as it is now
import {execFileSync} from 'node:child_process'
import {chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, realpathSync, rmSync, statfsSync, utimesSync, writeFileSync} from 'node:fs'
import {constants, setPriority} from 'node:os'
import {basename, dirname, join} from 'node:path'
import {
  cachedArchive, GENERATED, inputsHash, LOCAL, LOCK, main, patchFiles, putArchiveInPlace, putInPlace, readJson, sha256,
} from './engine-bundle.mjs'

const dev = process.argv.includes('--dev')
const upstream = readJson('engine/upstream.json')
const target = 'wasm32-unknown-unknown'

mkdirSync(LOCAL, {recursive: true})
const local = realpathSync(LOCAL)
const source = join(local, 'source')
const targetDir = join(local, 'target')
const llvm = process.env.LLVM_BIN ?? '/opt/homebrew/opt/llvm/bin'
const env = {
  ...process.env,
  RUSTUP_HOME: join(local, 'rustup'),
  CARGO_HOME: join(local, 'cargo'),
  // Without these, rustup follows upstream's toolchain file and installs what it asks for.
  RUSTUP_TOOLCHAIN: upstream.rust,
  RUSTUP_AUTO_INSTALL: '0',
  CARGO_TARGET_DIR: targetDir,
  // A build takes minutes, and left alone it takes every core from whoever is using the machine.
  CARGO_BUILD_JOBS: process.env.CARGO_BUILD_JOBS ?? '4',
  BINARYEN_CORES: process.env.CARGO_BUILD_JOBS ?? '4',
  // `ring` has C code, and Apple's clang can't compile for WebAssembly.
  CC_wasm32_unknown_unknown: join(llvm, 'clang'),
  AR_wasm32_unknown_unknown: join(llvm, 'llvm-ar'),
  CFLAGS_wasm32_unknown_unknown: `-ffile-prefix-map=${local}=/engine`,
}

const run = (command, args, options) => execFileSync(command, args, {stdio: 'inherit', env, ...options})
const cargo = args => run(join(local, 'cargo/bin/cargo'), args, {cwd: source})
const step = async (name, work) => {
  console.log(`engine: ${name}`)
  const started = performance.now()
  const result = await work()
  console.log(`engine: ${name} took ${((performance.now() - started) / 1000).toFixed(0)}s`)
  return result
}

const requireSpace = () => {
  const {bavail, bsize} = statfsSync(local)
  const free = (bavail * bsize) / 1e9
  if (free < 5) throw new Error(`only ${free.toFixed(1)} GB of disk is free; a first build needs more than 5.`)
}

/** Downloads a pinned tool and returns its path, refusing anything but the recorded checksum. */
const download = async ({url, sha256: expected}) => {
  // Under its own name: rustup's installer decides what to do by what it's called.
  const path = join(local, 'downloads', expected.slice(0, 12), basename(url))
  if (existsSync(path) && sha256(path) === expected) return path
  const response = await fetch(url)
  if (!response.ok) throw new Error(`${url} answered ${response.status}`)
  mkdirSync(dirname(path), {recursive: true})
  writeFileSync(path, Buffer.from(await response.arrayBuffer()))
  const actual = sha256(path)
  if (actual === expected) return path
  rmSync(path)
  throw new Error(`${url} has sha256 ${actual}, expected ${expected}`)
}

const unpackedTool = async name => {
  const dir = join(local, 'tools', `${name}-${upstream.tools[name].version}`)
  const archive = await download(upstream.tools[name])
  mkdirSync(dir, {recursive: true})
  run('tar', ['-xzf', archive, '-C', dir, '--strip-components', '1'])
  return dir
}

const installRust = async () => {
  if (!existsSync(join(local, 'cargo/bin/rustup'))) {
    const installer = await download(upstream.tools.rustup)
    chmodSync(installer, 0o755)
    // RUSTUP_TOOLCHAIN would make the installer look for a toolchain that isn't there yet.
    run(installer, ['-y', '--no-modify-path', '--profile', 'minimal', '--default-toolchain', 'none'],
      {env: {...env, RUSTUP_TOOLCHAIN: undefined, RUSTUP_INIT_SKIP_PATH_CHECK: 'yes'}})
  }
  if (existsSync(join(local, `rustup/toolchains/${upstream.rust}-aarch64-apple-darwin/lib/rustlib/${target}`))) return
  run(join(local, 'cargo/bin/rustup'), ['toolchain', 'install', upstream.rust, '--profile', 'minimal', '--target', target, '--no-self-update'])
}

const git = (args, extraEnv = {}) =>
  execFileSync('git', args, {cwd: source, encoding: 'utf8', env: {...process.env, ...extraEnv}}).trim()

/** Runs git commands on a throwaway index, leaving the checkout alone. */
const withScratchIndex = work => {
  const index = join(source, '.git/engine-index')
  rmSync(index, {force: true})
  try {
    return work((...args) => git(args, {GIT_INDEX_FILE: index}))
  } finally {
    rmSync(index, {force: true})
  }
}

/** A commit per patch on top of upstream; the same inputs always give the same commit. */
const patchedCommit = () =>
  withScratchIndex(scratch => {
    const identity = ['AUTHOR', 'COMMITTER'].flatMap(role => [
      [`GIT_${role}_NAME`, 'achat'], [`GIT_${role}_EMAIL`, 'engine@localhost'], [`GIT_${role}_DATE`, '2000-01-01T00:00:00Z'],
    ])
    let commit = upstream.commit
    scratch('read-tree', commit)
    for (const patch of patchFiles()) {
      try {
        scratch('apply', '--cached', realpathSync(patch))
      } catch {
        throw new Error(`${patch} doesn’t apply to ${upstream.commit}. See "Moving to a newer upstream" in engine/README.md.`)
      }
      commit = git(['commit-tree', scratch('write-tree'), '-p', commit, '-m', basename(patch, '.patch')], Object.fromEntries(identity))
    }
    return commit
  })

const workingTree = () =>
  withScratchIndex(scratch => {
    scratch('read-tree', 'HEAD')
    scratch('add', '--all')
    return scratch('write-tree')
  })

/** Checks out upstream plus our patches, touching only files that change so that cargo rebuilds little. */
const prepareSource = () => {
  if (!existsSync(join(source, '.git'))) {
    mkdirSync(source, {recursive: true})
    git(['init', '--quiet'])
    git(['remote', 'add', 'origin', upstream.repository])
  }
  try {
    git(['cat-file', '-e', `${upstream.commit}^{tree}`])
  } catch {
    run('git', ['fetch', '--quiet', '--depth', '1', upstream.repository, upstream.commit], {cwd: source})
  }
  const wanted = patchedCommit()
  let head
  try {
    head = git(['rev-parse', '--verify', '--quiet', 'HEAD^{tree}'])
  } catch {
    return git(['checkout', '--quiet', '--detach', wanted])
  }
  const working = workingTree()
  if (working === git(['rev-parse', `${wanted}^{tree}`])) {
    git(['checkout', '--quiet', '--detach'])
    git(['reset', '--quiet', '--mixed', wanted])
  } else if (working === head) {
    git(['checkout', '--quiet', '--detach', wanted])
  } else {
    throw new Error(`${LOCAL}/source has changes that no patch contains. Save them as a patch (see engine/README.md), ` +
      'build them as they are with `pnpm engine:build --dev`, or throw them away.')
  }
}

const checkRustVersion = () => {
  const channel = /^channel = "(.+)"/m.exec(readFileSync(join(source, 'rust-toolchain.toml'), 'utf8'))?.[1]
  if (channel !== upstream.rust) throw new Error(`upstream uses Rust ${channel}, but engine/upstream.json says ${upstream.rust}`)
}

/** Upstream commits protocol.ts, so only our own changes can make it disagree with the Rust code. */
const syncTypes = () => {
  // Upstream optimises dependencies and keeps debug information even here, for a program that runs once.
  const cheap = ['--config', 'profile.dev.package."*".opt-level=0', '--config', 'profile.dev.debug=false']
  const generate = ['--locked', '-p', 'sable-core', '--example', 'generate-types', '--features', 'typegen', ...cheap]
  cargo(['build', ...generate])
  if (dev) return cargo(['run', '--quiet', ...generate])
  try {
    cargo(['run', '--quiet', ...generate, '--', '--check'])
  } catch {
    throw new Error('src/generated/protocol.ts in the patches doesn’t match their Rust code. `pnpm engine:build --dev` writes it; then save the patch again.')
  }
}

const compile = () => {
  const profile = dev ? 'wasm-dev' : 'wasm-release'
  // Without the remapping, panic messages in the bundle carry this machine's paths.
  const flags = [
    `--remap-path-prefix=${join(local, 'cargo')}=/cargo`,
    `--remap-path-prefix=${join(local, 'rustup')}=/rustup`,
    `--remap-path-prefix=${source}=/sable`,
  ]
  // One at a time: cargo gives crates built together the same features, which would put SQLite into the engine too.
  for (const {crate} of MODULES)
    run(join(local, 'cargo/bin/cargo'), ['build', '--locked', '-p', crate, '--target', target, '--profile', profile],
      {cwd: source, env: {...env, CARGO_ENCODED_RUSTFLAGS: flags.join('\x1f')}})
  return join(targetDir, target, profile)
}

const MODULES = [
  {crate: 'sable-wasm', name: 'sable_wasm', optimise: ['-O3', '--gufa', '-O3']},
  // Holds the search index. Nothing in it runs hot, so it's kept small.
  {crate: 'sable-search-worker', name: 'sable_search_worker', optimise: ['-Oz']},
]
const FILES = ['LICENSE', 'protocol.ts', ...MODULES.flatMap(({name}) => [`${name}.d.ts`, `${name}.js`, `${name}_bg.wasm`])]

const collect = to => {
  for (const file of FILES) copyFileSync(join(local, 'out', file), join(to, file))
}

const packArchive = archive => {
  const out = join(local, 'out')
  // Fixed times and owners: the same files always give the same archive.
  for (const file of FILES) utimesSync(join(out, file), 0, 0)
  mkdirSync(dirname(archive), {recursive: true})
  run('tar', ['-czf', archive, '--format', 'ustar', '--uid', '0', '--gid', '0', '--uname', '', '--gname', '',
    '--no-mac-metadata', '--options', 'gzip:!timestamp,gzip:compression-level=9', '-C', out, ...FILES])
}

await main(async () => {
  setPriority(constants.priority.PRIORITY_LOW)
  requireSpace()
  if (!existsSync(env.CC_wasm32_unknown_unknown)) {
    throw new Error(`no clang at ${llvm}. Run \`brew install llvm\`, or set LLVM_BIN to a clang that can compile for WebAssembly.`)
  }
  const [bindgen, binaryen] = await step('getting tools', async () => {
    await installRust()
    return [await unpackedTool('wasm-bindgen'), await unpackedTool('binaryen')]
  })
  if (!dev || !existsSync(source)) await step('getting the source', prepareSource)
  checkRustVersion()
  if (dev || patchFiles().length) await step(dev ? 'generating protocol.ts' : 'checking protocol.ts', syncTypes)
  const compiled = await step('compiling', compile)

  const out = join(local, 'out')
  rmSync(out, {recursive: true, force: true})
  for (const {name, optimise} of MODULES) {
    const bound = join(out, `${name}_bg.wasm`)
    await step(`binding ${name}`, () => run(join(bindgen, 'wasm-bindgen'),
      ['--target', 'web', '--out-dir', out, '--out-name', name, ...(dev ? [] : ['--remove-producers-section']), join(compiled, `${name}.wasm`)]))
    // Without -g, wasm-opt also drops the function names: half of the file.
    if (!dev) await step(`optimising ${name}`, () => run(join(binaryen, 'bin/wasm-opt'), [...optimise, bound, '-o', bound]))
  }
  copyFileSync(join(source, 'src/generated/protocol.ts'), join(out, 'protocol.ts'))
  copyFileSync(join(source, 'LICENSE'), join(out, 'LICENSE'))

  if (dev) {
    putInPlace('dev', collect)
    return console.log(`engine: development build in ${GENERATED}. \`pnpm engine:fetch\` puts the locked one back.`)
  }
  const hash = inputsHash()
  packArchive(cachedArchive(hash))
  const lock = {hash, sha256: sha256(cachedArchive(hash))}
  writeFileSync(LOCK, `${JSON.stringify(lock, null, 2)}\n`)
  putArchiveInPlace(lock)
  console.log(`engine: built ${hash}. Commit engine/lock.json, and run \`pnpm engine:publish\` for CI and other machines.`)
})

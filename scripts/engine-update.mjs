#!/usr/bin/env node
// Moves the engine to Sable's newest commit: engine/upstream.json, and those of our patches that have to change for it.
// Builds nothing, and runs nothing of what it fetches. See "Moving to a newer upstream" in engine/README.md.
//
//   pnpm engine:update            in this checkout, for `pnpm engine:build`
//   pnpm engine:update --types    after a build that said that protocol.ts doesn't match: has the types written again
//   pnpm engine:update --offered  as the first, but what the open pull request has already isn't done again (engine-update.yml)
//
// What it found goes into .local/engine/update/plan.json, and engine-offer.mjs makes the pull request's text from it.
import {execFileSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {dirname, join, resolve} from 'node:path'
import {quote} from './quote.mjs'
import {inputsHash, LIBRARY_PATCHES, LOCAL, LOCK, main, PATCHES, patchFiles, readJson} from './engine-bundle.mjs'

export const UPSTREAM = 'engine/upstream.json'
export const TYPES = 'src/generated/protocol.ts'
/** What the generated types are beyond our patches. `--types` writes it, and it's always the last one. The workflow never takes
 *  it from its build, because code in it runs wherever the tests do: somebody has to read it first. */
export const TYPES_PATCH = join(PATCHES, '9999-generated-types.patch')
export const PLAN = join(LOCAL, 'update/plan.json')
export const BRANCH = 'engine-update'
export const isCommit = text => /^[0-9a-f]{40}$/.test(text)
/** Who makes the commits of the workflow. A commit by anybody else on its branch is somebody's work, which it keeps. */
export const ROBOT = '41898282+github-actions[bot]@users.noreply.github.com'

// ——— What Sable uses ———

const only = (text, pattern, what) => {
  const found = [...new Set([...text.matchAll(pattern)].map(match => match.slice(1).join(' ')))]
  if (found.length !== 1) throw new Error(`Sable names ${found.length || 'no'} ${what}${found.length ? 's' : ''}, and it should be one. Look what changed there.`)
  return found[0]
}

/** The commit of matrix-rust-sdk that Sable's Cargo.toml names. */
export const libraryIn = (repository, manifest) => {
  const [from, commit] = only(manifest, /^matrix-sdk[\w-]* = \{.*?git = "([^"]+)".*?rev = "([0-9a-f]{40})"/gm, 'matrix-rust-sdk').split(' ')
  if (from !== repository) throw new Error('Sable takes matrix-rust-sdk from another place now. Look at that before following it.')
  return commit
}

/** What engine/upstream.json has to say for Sable's `commit`, from its own files. The checksums are those that Sable checks too. */
export const readPins = (before, commit, {manifest, lock, toolchain, tools}) => {
  const {repository} = before.library
  const toolAt = (name, version) => {
    const {url, version: old, sha256} = before.tools[name]
    if (version === old) return {version, url, sha256}
    const part = tools.split(/^(?=\[)/m).find(each => each.startsWith(`[tools."github:`) && each.includes(`/${name}"."platforms.macos-arm64"]`)) ?? ''
    const checksum = /^checksum = "sha256:([0-9a-f]{64})"$/m.exec(part)?.[1]
    const address = url.replaceAll(old, version)
    // Its address names the version, so that the checksum is known to be for that one.
    if (!checksum || !part.includes(`url = "${address}"`)) throw new Error(`Sable’s .mise/mise.lock has no checksum of ${name} ${version} for Apple silicon at ${address}.`)
    return {version, url: address, sha256: checksum}
  }
  return {
    ...before, commit, library: {repository, commit: libraryIn(repository, manifest)},
    rust: only(toolchain, /^channel = "(\d+\.\d+\.\d+)"$/gm, 'Rust version'),
    tools: {
      ...before.tools,
      'wasm-bindgen': toolAt('wasm-bindgen', only(lock, /^name = "wasm-bindgen"\nversion = "(\d+\.\d+\.\d+)"$/gm, 'wasm-bindgen version')),
      binaryen: toolAt('binaryen', only(tools, /^\[\[tools\."github:WebAssembly\/binaryen"\]\]\nversion = "(\d+)"$/gm, 'binaryen version')),
    },
  }
}

// ——— What somebody has to know ———

const placeOf = source => source?.replace(/[?#].*$/, '')
/** What the engine is made of by a Cargo.lock, with what's only used while it's built. Sable has more, for its own apps. */
export const readPackages = (lock, roots = ['sable-wasm', 'sable-search-worker']) => {
  const all = Map.groupBy(lock.split(/^\[\[package\]\]$/m).slice(1).map(text => {
    const read = key => new RegExp(`^${key} = "(.*)"$`, 'm').exec(text)?.[1]
    const needs = /^dependencies = \[\n(.*?)^\]$/ms.exec(text)?.[1] ?? ''
    return {name: read('name'), version: read('version'), source: read('source'), checksum: read('checksum'), needs: [...needs.matchAll(/"([^"]+)"/g)].map(([, need]) => need)}
  }), ({name}) => name)
  const found = new Set()
  const add = need => {
    const [name, version] = need.split(' ')
    const those = (all.get(name) ?? []).filter(each => !version || each.version === version)
    if (!those.length) throw new Error(`Sable’s Cargo.lock has no ${name}.`)
    for (const each of those) {
      if (found.has(each)) continue
      found.add(each)
      each.needs.forEach(add)
    }
  }
  roots.forEach(add)
  return [...found]
}

/** Packages that aren't as before, and how. Without Sable's own crates and those of the library, whose code is compared itself. */
export const comparePackages = (before, after, library) => after.flatMap(each => {
  const old = before.filter(({name}) => name === each.name)
  const place = placeOf(each.source)
  const known = old.filter(({source}) => placeOf(source) === place)
  if (known.some(({version, source, checksum}) => version === each.version && source === each.source && checksum === each.checksum)) return []
  if ((!place || place === `git+${library}`) && (known.length || (!old.length && !place))) return []
  const how = !old.length ? 'new' : !known.length ? 'moved' : place?.startsWith('git+') ? 'commit' : known.some(({version}) => version === each.version) ? 'content' : 'version'
  const commitOf = source => source?.split('#')[1]
  return [{name: each.name, version: each.version, place: place ?? 'Sable itself', how, ...(how === 'commit' && {from: commitOf(known[0].source), to: commitOf(each.source)})}]
})

/** What runs on the machine that builds, apart from the code of the packages. */
export const findRunning = paths => paths.filter(path => /(?:^|\/)build\.rs$|^\.cargo\//.test(path))

/** The files that decide what's stored on a device and how, in Sable's core and in the library. Without the search
 *  index, which is made anew from the messages. */
const STORES = [
  /^crates\/sable-core\/src\/(?:store\w*|session|sealed_account_data|credentials|open_databases|account_lock|secrets)\.rs$/, /^crates\/sable-wasm\/src\/session_store\.rs$/,
  /^crates\/matrix-sdk-(?:indexeddb|store-encryption)\/src\//, /^crates\/matrix-sdk-(?:base|crypto|common)\/src\/(?:store|olm|\w*_store)(?:\.rs$|\/)/,
  /^crates\/matrix-sdk-base\/src\/room\/room_info\.rs$/, /^crates\/.*migrat/i,
]
const IS_TEST = /(?:^|[/_])tests?(?:\.rs$|\/)|\/changelog\.d\/|\.md$/
export const findStores = paths => paths.filter(path => !IS_TEST.test(path) && STORES.some(store => store.test(path)))

/** The numbers of what's stored that a diff changes, wherever they are: `const CURRENT_DB_VERSION: u32 = 16;` */
export const findVersions = diff => {
  const found = new Map()
  let path
  for (const line of diff.split('\n')) {
    path = /^diff --git a\/.* b\/(.*)$/.exec(line)?.[1] ?? path
    const [, sign, name, value] = /^([-+])\s*(?:pub(?:\([^)]*\))? )?const (\w*(?:VERSION|SCHEMA)\w*): [^=]+ = (.*?);/.exec(line) ?? []
    if (!name || IS_TEST.test(path)) continue
    const key = `${path} ${name}`
    found.set(key, {path, name, from: null, to: null, ...found.get(key), [sign === '-' ? 'from' : 'to']: value})
  }
  return [...found.values()].filter(({from, to}) => from !== to)
}

// ——— The sources ———

export const git = (repository, args, {env, ...options} = {}) => execFileSync('git', ['-C', repository, '-c', 'gc.auto=0', ...args], {encoding: 'utf8', maxBuffer: 1 << 28, stdio: ['pipe', 'pipe', 'pipe'], env: {...process.env, ...env}, ...options})

/** All commits, and of the files only those that are looked at. */
export const clone = (name, url) => {
  const path = join(LOCAL, 'update', `${name}.git`)
  if (!existsSync(path)) {
    mkdirSync(path, {recursive: true})
    git(path, ['init', '--quiet', '--bare'])
    git(path, ['remote', 'add', 'origin', url])
    git(path, ['config', 'remote.origin.promisor', 'true'])
    git(path, ['config', 'remote.origin.partialclonefilter', 'blob:none'])
  }
  git(path, ['fetch', '--quiet', '--filter=blob:none', '--no-tags', 'origin', '+refs/heads/*:refs/heads/*'])
  return path
}

/** Our patches on top of `to`. Where one no longer fits as it is, Git merges it with what changed `from` there, and what
 *  comes out is the new patch. The types are never merged: that part of a patch goes, and the build writes them again. */
export const movePatches = (repository, from, to, patches) => {
  const index = resolve(repository, 'update-index')
  const inIndex = (...args) => git(repository, args, {env: {GIT_INDEX_FILE: index}})
  let said = ''
  const apply = (tree, patch, ...options) => {
    rmSync(index, {force: true})
    inIndex('read-tree', tree)
    try {
      git(repository, ['apply', '--cached', ...options, '-'], {env: {GIT_INDEX_FILE: index}, input: patch})
      return inIndex('write-tree').trim()
    } catch (error) {
      said = error.stderr
      return null
    }
  }
  const unmerged = () => [...new Set(inIndex('ls-files', '--unmerged').split('\n').filter(Boolean).map(line => line.split('\t')[1]))]
  try {
    // Git finds what a patch was made for by the files as they were then, so they have to exist.
    let old = `${from}^{tree}`
    for (const {text} of patches) old = apply(old, text) ?? old
    let tree = git(repository, ['rev-parse', `${to}^{tree}`]).trim()
    const moved = []
    for (const {path, text} of patches) {
      const asIs = apply(tree, text)
      if (asIs) {
        moved.push({path, text, outcome: 'fits'})
        tree = asIs
        continue
      }
      if (path === TYPES_PATCH) continue
      const without = apply(tree, text, `--exclude=${TYPES}`)
      const next = without ?? apply(tree, text, '--3way', `--exclude=${TYPES}`)
      if (!next) return {tree, patches: [...moved, {path, text, outcome: 'conflict', files: unmerged(), said}]}
      // They have the same now.
      if (next === tree) {
        moved.push({path, text, outcome: 'taken'})
        continue
      }
      const about = text.slice(0, text.search(/^diff --git /m))
      moved.push({path, text: about + git(repository, ['diff', '--full-index', tree, next]), outcome: without ? 'types' : 'merged'})
      tree = next
    }
    return {tree, patches: moved}
  } finally {
    rmSync(index, {force: true})
  }
}

// ——— Doing it ———

const here = (...args) => execFileSync('git', args, {encoding: 'utf8', maxBuffer: 1 << 28})
const readPatches = dir => patchFiles(dir).map(path => ({path, text: readFileSync(path, 'utf8')}))
/** Our inputs of a build at a commit of this repository, by path. */
const inputsAt = ref => Object.fromEntries(here('ls-tree', '-r', '--name-only', ref, 'engine/').split('\n')
  .filter(path => path === UPSTREAM || path.endsWith('.patch')).map(path => [path, here('show', `${ref}:${path}`)]))
const writeInputs = inputs => {
  for (const path of [...patchFiles(PATCHES), ...patchFiles(LIBRARY_PATCHES)]) rmSync(path)
  for (const [path, text] of Object.entries(inputs)) {
    mkdirSync(dirname(path), {recursive: true})
    writeFileSync(path, text)
  }
}
const withoutTypes = inputs => Object.fromEntries(Object.entries(inputs).filter(([path]) => path !== TYPES_PATCH))
const isSame = (one, other) => JSON.stringify(Object.entries(one).sort()) === JSON.stringify(Object.entries(other).sort())

/** What else of Sable's gets into the engine, or decides what's built. */
const ALSO = ['Cargo.toml', 'Cargo.lock', '.cargo', 'rust-toolchain.toml', TYPES]
const LIBRARY = ['crates', 'testing', 'Cargo.toml', '.cargo']

/** The folders of these crates, wherever they are. */
const foldersOf = (repository, commit, names) => git(repository, ['ls-tree', '-r', '--name-only', commit]).split('\n').filter(path => path.endsWith('/Cargo.toml'))
  .filter(path => names.includes(/^\[package\]\n[^[]*?^name = "(.*)"$/m.exec(git(repository, ['show', `${commit}:${path}`]))?.[1])).map(path => dirname(path))

/** From the pins of `before` to those of `after`, or to Sable's newest commit. */
const makePlan = (before, patches, after) => {
  const [core, library] = [clone('core', before.repository), clone('library', before.library.repository)]
  const read = (commit, path) => git(core, ['show', `${commit}:${path}`])
  const commit = after?.commit ?? git(core, ['rev-parse', 'refs/heads/main']).trim()
  after ??= readPins(before, commit, {manifest: read(commit, 'Cargo.toml'), lock: read(commit, 'Cargo.lock'), toolchain: read(commit, 'rust-toolchain.toml'), tools: read(commit, '.mise/mise.lock')})
  let isBackwards = false
  try {
    git(core, ['merge-base', '--is-ancestor', before.commit, commit])
  } catch {
    isBackwards = true
  }
  const packages = [before.commit, commit].map(at => readPackages(read(at, 'Cargo.lock')))
  const folders = [before.commit, commit].flatMap((at, i) => {
    const names = packages[i].filter(({source}) => !source).map(({name}) => name)
    const found = foldersOf(core, at, names)
    if (found.length !== names.length) throw new Error(`Of ${names.length} crates of Sable’s own, ${found.length} were found at ${at}.`)
    return found
  })
  const look = (repository, from, to, dir, paths) => {
    const diff = from === to ? '' : git(repository, ['diff', '--no-renames', '--unified=0', from, to, '--', ...paths])
    const files = [...diff.matchAll(/^diff --git a\/.* b\/(.*)$/gm)].map(([, path]) => path)
    // The library is put on top of a newer one now and then, so there it says nothing.
    return {
      from, to, paths, files: files.length, running: findRunning(files), stores: findStores(files), versions: findVersions(diff),
      commits: from === to ? [] : git(repository, ['log', '--no-merges', '--format=%h %s', `${from}..${to}`, '--', ...paths]).split('\n').filter(Boolean),
      patches: movePatches(repository, from, to, patches.filter(({path}) => dirname(path) === dir)).patches,
    }
  }
  return {
    pins: {before, after}, isBackwards, packages: comparePackages(...packages, before.library.repository),
    core: look(core, before.commit, commit, PATCHES, [...new Set(folders)].sort().concat(ALSO)),
    library: look(library, before.library.commit, after.library.commit, LIBRARY_PATCHES, LIBRARY),
  }
}

/** The engine that a plan makes. Of patches after one that doesn't fit, nothing is known, so they stay as they were. */
const inputsOf = ({pins, core, library}, patches) => {
  const all = [...core.patches, ...library.patches]
  const planned = all.filter(({outcome}) => outcome !== 'taken')
  const isStuck = planned.some(({outcome}) => outcome === 'conflict')
  const kept = isStuck ? patches.filter(({path}) => path !== TYPES_PATCH && !all.some(patch => patch.path === path)) : []
  return Object.fromEntries([[UPSTREAM, `${JSON.stringify(pins.after, null, 2)}\n`], ...[...planned, ...kept].map(({path, text}) => [path, text])])
}

/** What `protocol.ts` has to be in a bundle made from these: Sable's, with our patches. Null if they don't fit. */
const typesOf = inputs => {
  const {repository, commit} = JSON.parse(inputs[UPSTREAM])
  const core = clone('core', repository)
  const ours = Object.entries(inputs).filter(([path]) => dirname(path) === PATCHES).sort().map(([path, text]) => ({path, text}))
  const {tree, patches} = movePatches(core, commit, commit, ours)
  return patches.length === ours.length && patches.every(({outcome}) => outcome === 'fits') ? createHash('sha256').update(git(core, ['show', `${tree}:${TYPES}`])).digest('hex') : null
}

/** The branch's newest commit, or null, and what's offered there: in an open pull request, or by somebody who has no pull
 *  request yet. A branch that was merged is over. */
const readOffer = () => {
  const head = here('ls-remote', 'origin', `refs/heads/${BRANCH}`).split('\t')[0] || null
  const pulls = JSON.parse(execFileSync('gh', ['api', `repos/{owner}/{repo}/pulls?state=all&base=main&head={owner}:${BRANCH}&per_page=100`], {encoding: 'utf8'}))
  const pull = pulls.find(({state}) => state === 'open')
  if (!head || (!pull && pulls.some(({merged_at: at, head: {sha}}) => at && sha === head))) return {head, offer: null}
  here('fetch', '--quiet', '--no-tags', 'origin', head)
  // Who amends a commit stays only its committer.
  const isSomebodys = here('log', '--format=%ae%n%ce', `HEAD..${head}`).split('\n').filter(Boolean).some(who => who !== ROBOT)
  if (!pull && !isSomebodys) return {head, offer: null}
  return {head, offer: {
    inputs: inputsAt(head), hash: JSON.parse(here('show', `${head}:${LOCK}`)).hash,
    isOpen: !!pull, isBeingMerged: pull?.draft === false, isSomebodys,
    files: here('diff', '--name-only', `HEAD...${head}`).split('\n').filter(path => path && path !== LOCK),
  }}
}

const writeTypes = () => {
  execFileSync(process.execPath, ['scripts/engine-build.mjs', '--dev'], {stdio: 'inherit'})
  const base = existsSync(TYPES_PATCH) ? 'HEAD~1' : 'HEAD'
  const patch = git(join(LOCAL, 'source'), ['diff', '--full-index', base, '--', TYPES])
  git(join(LOCAL, 'source'), ['checkout', '--quiet', 'HEAD', '--', TYPES])
  if (patch) writeFileSync(TYPES_PATCH, patch)
  else rmSync(TYPES_PATCH, {force: true})
}

const update = () => {
  const range = (what, {from, to, files, commits}) => console.log(`engine: ${what} from ${from} to ${to}: ${commits.length} commits, ${files} files in what we use`)
  const patches = [...readPatches(PATCHES), ...readPatches(LIBRARY_PATCHES)]
  const {head, offer} = process.argv.includes('--offered') ? readOffer() : {head: null, offer: null}
  if (offer?.isBeingMerged) return {state: 'nothing', why: 'The open pull request isn’t a draft any more, so it’s left as it is.'}
  const before = readJson(UPSTREAM)
  const plan = {...makePlan(before, patches, offer?.isSomebodys ? JSON.parse(offer.inputs[UPSTREAM]) : undefined), offered: head, byHand: offer?.isSomebodys ? offer.files : null}
  let inputs = inputsOf(plan, patches)
  range('Sable', plan.core)
  range('matrix-rust-sdk', plan.library)
  if (head) console.log(`engine: the branch ${BRANCH} is at ${head}, ${!offer ? 'without an open pull request' : offer.isSomebodys ? 'with somebody’s commits, which stay' : 'made by this workflow'}`)
  if (offer && (offer.isSomebodys || isSame(withoutTypes(inputs), withoutTypes(offer.inputs)))) inputs = offer.inputs
  plan.types = typesOf(inputs)
  const old = inputsHash()
  writeInputs(inputs)
  const hash = inputsHash()
  if (hash === old) return {...plan, state: 'nothing', why: 'The engine is made of Sable’s newest commit already.'}
  if (offer?.isOpen && hash === offer.hash) return {...plan, state: 'nothing', why: 'The open pull request has it already.'}
  const isStuck = !offer?.isSomebodys && [...plan.core.patches, ...plan.library.patches].some(({outcome}) => outcome === 'conflict')
  return {...plan, state: isStuck ? 'conflict' : 'build', why: isStuck ? 'A patch no longer fits.' : 'There is a new engine to build.'}
}

if (import.meta.main) await main(() => {
  if (process.argv.includes('--types')) return writeTypes()
  const plan = update()
  mkdirSync(dirname(PLAN), {recursive: true})
  writeFileSync(PLAN, JSON.stringify(plan, null, 2))
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `state=${plan.state}\n`)
  console.log(`engine: ${plan.why}`)
  for (const {path, outcome, files, said} of [...plan.core?.patches ?? [], ...plan.library?.patches ?? []]) {
    const words = {fits: 'fits', taken: 'Sable has the same now, so it goes', merged: 'fits after a merge; read it', types: 'fits, but for the generated types, which have to be written anew', conflict: `DOESN’T FIT ANY MORE${files?.length ? `, in ${files.map(file => quote(file)).join(', ')}` : ''}. The ones after it weren’t tried. Git says:`}
    console.log(`  ${path}: ${words[outcome]}`)
    for (const line of said?.trim().split('\n') ?? []) console.log(`    ${quote(line, 300)}`)
  }
})

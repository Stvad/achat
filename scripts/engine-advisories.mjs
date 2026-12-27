#!/usr/bin/env node
// Opens an issue when matrix-rust-sdk has published a security advisory for the version in our engine, and Sable's newest
// hasn't got the fix either. Otherwise the daily update brings it (engine/README.md). For .github/workflows/engine-update.yml.
//   node scripts/engine-advisories.mjs [--dry-run]
// The issues are public: they say what others have published, never what it means for achat.
import {execFileSync} from 'node:child_process'
import {readFileSync} from 'node:fs'
import {LIBRARY_PATCHES, main, patchFiles, readJson, RELEASES} from './engine-bundle.mjs'
import {clone, git, libraryIn, UPSTREAM} from './engine-update.mjs'
import {quote} from './quote.mjs'

const SDK = 'matrix-org/matrix-rust-sdk'
const LABEL = 'security update'

const IDS = /\b(?:GHSA(?:-[0-9a-z]{4}){3}|CVE-\d{4}-\d{4,})\b/gi
const idsIn = text => text.match(IDS) ?? []
const isNamed = (id, named) => named.some(each => each.toUpperCase() === id?.toUpperCase())
/** Of a crate's Cargo.toml. */
export const versionIn = manifest => /^version = "([\d.]+)"$/m.exec(manifest.split(/^(?=\[)/m).find(part => part.startsWith('[package]\n')) ?? '')?.[1] ?? null
/** Of a patch, what we say about it. The rest quotes the library. */
export const idsInPatch = patch => idsIn(patch.split(/^diff --git /m)[0])

// ——— Versions ———

const parse = text => /^v?(\d+)(?:\.(\d+))?(?:\.(\d+))?$/.exec(text)?.slice(1).map(part => Number(part ?? 0)) ?? null
const compare = (a, b) => a.map((part, i) => part - b[i]).find(difference => difference !== 0) ?? 0
const HOLDS = {'<': n => n < 0, '<=': n => n <= 0, '>': n => n > 0, '>=': n => n >= 0, '=': n => n === 0}

/** “>= 0.8.0, < 0.16.1” or “0.7.0”, or null if it's written in another way. */
const readRange = text => {
  if (parse((text ?? '').trim())) return [{sign: '=', version: parse(text.trim())}]
  const bounds = (text ?? '').split(',').map(part => {
    const [, sign, version] = /^\s*(<=|>=|<|>|=)\s*(\S+)\s*$/.exec(part) ?? []
    return sign && parse(version) && {sign, version: parse(version)}
  })
  return bounds.every(Boolean) ? bounds : null
}

/** What an advisory says about one crate, against a version of it: `fixed`, `affected` or `unclear`. */
export const compareFix = ({range, fixed}, version) => {
  const [ours, bounds, fix] = [parse(version ?? ''), readRange(range), parse((fixed ?? '').trim())]
  if (!ours || !(bounds || fix)) return 'unclear'
  const isIn = bounds?.every(({sign, version: bound}) => HOLDS[sign](compare(ours, bound)))
  if (!fix) return isIn ? 'affected' : 'fixed' // no fix yet, or several
  if (compare(ours, fix) < 0) return isIn ?? true ? 'affected' : 'fixed' // or from before the mistake was made
  return !bounds || (isIn && bounds.some(({sign}) => !sign.startsWith('>'))) ? 'unclear' : 'fixed'
}

/** `versions` by crate, and the ids that the changelogs there and our patches name. Such a fix can be in there before
 *  its version is. */
export const judge = ({id, cve, parts}, {versions, named}) => {
  if (isNamed(id, named) || isNamed(cve, named)) return 'fixed'
  const verdicts = parts.map(part => compareFix(part, versions[part.crate]))
  return ['affected', 'unclear'].find(verdict => verdicts.includes(verdict)) ?? (verdicts.length ? 'fixed' : 'unclear')
}

/** Those that neither we nor Sable's newest version have a fix for, or where that can't be told. */
export const findOpen = (advisories, ours, newest) => advisories.filter(advisory => judge(advisory, ours) !== 'fixed' && judge(advisory, newest) !== 'fixed')

// ——— What it says ———

const textOf = value => (typeof value === 'string' ? value : '')
export const readAdvisories = answer => answer.flatMap(({ghsa_id: ghsa, cve_id: cve, summary, severity, state, published_at: at, withdrawn_at: withdrawn, vulnerabilities}) => {
  const [id] = idsIn(textOf(ghsa))
  if (state !== 'published' || withdrawn || !id) return []
  const parts = (vulnerabilities ?? []).map(each => ({crate: textOf(each.package?.name).trim(), range: textOf(each.vulnerable_version_range), fixed: textOf(each.patched_versions)}))
  return [{id, cve: idsIn(textOf(cve))[0] ?? null, title: textOf(summary), severity: textOf(severity), day: /^\d{4}-\d\d-\d\d/.exec(textOf(at))?.[0] ?? 'an unknown day', parts}]
})

const MARK = '<!-- advisory: '
export const idOfIssue = body => new RegExp(`^${MARK}(GHSA[-0-9a-z]+) -->`, 'i').exec(body ?? '')?.[1] ?? null

export const describe = (advisory, ours) => {
  const {id, title, severity, day, parts} = advisory
  const isAffected = judge(advisory, ours) === 'affected'
  const WORDS = {fixed: 'has the fix', affected: 'doesn’t have the fix', unclear: 'can’t be compared'}
  return {
    title: isAffected ? `matrix-rust-sdk: the engine needs the fix of ${id}` : `matrix-rust-sdk: it can’t be told whether the engine has the fix of ${id}`,
    body: `${MARK}${id} -->
matrix-rust-sdk published [${id}](https://github.com/${SDK}/security/advisories/${id}) on ${day}, with the severity ${quote(severity)}:

> ${quote(title, 300)}

${parts.map(part => `- ${quote(part.crate)}: affected ${quote(part.range)}, fixed in ${quote(part.fixed)}. Ours calls itself ${quote(ours.versions[part.crate] ?? 'nothing known')}, which ${WORDS[compareFix(part, ours.versions[part.crate])]}.`).join('\n') || 'It doesn’t say which versions.'}

Sable’s newest version doesn’t have the fix either, or it can’t be told, so the daily update of the engine doesn’t bring it. Only version numbers, and the ids in the changelogs and in our patches, were compared. Whether it matters for achat, nobody has looked at yet.

What to do is under “Moving to a newer upstream” in [engine/README.md](https://github.com/${RELEASES}/blob/main/engine/README.md#moving-to-a-newer-upstream). This was opened by \`scripts/engine-advisories.mjs\`, and doesn’t come back once it’s closed.
`,
  }
}

// ——— Asking ———

const gh = (args, input) => execFileSync('gh', args, {input, encoding: 'utf8', maxBuffer: 1 << 28, stdio: ['pipe', 'pipe', 'inherit']})
const pages = path => JSON.parse(gh(['api', path, '--paginate', '--slurp'])).flat()

/** Only of the crates that an advisory names. */
const readVersions = (library, commit, crates) => Object.fromEntries(crates.map(crate => {
  if (!/^[a-z][\w-]*$/.test(crate)) return [crate, null]
  try {
    return [crate, versionIn(git(library, ['show', `${commit}:crates/${crate}/Cargo.toml`]))]
  } catch {
    return [crate, null]
  }
}))
const readNamed = (library, commit) => git(library, ['ls-tree', '-r', '--name-only', commit, 'crates/']).split('\n')
  .filter(path => /^crates\/[^/]+\/(?:CHANGELOG\.md|changelog\.d\/[^/]+\.md)$/.test(path)).flatMap(path => idsIn(git(library, ['show', `${commit}:${path}`])))

if (import.meta.main) await main(() => {
  const before = readJson(UPSTREAM)
  const advisories = readAdvisories(pages(`repos/${SDK}/security-advisories?per_page=100`))
  // It has published some. Without any, something else is wrong, and silence would look like good news.
  if (!advisories.length) throw new Error(`no advisory of ${SDK} could be read.`)
  const crates = [...new Set(advisories.flatMap(({parts}) => parts.map(({crate}) => crate)))]
  const library = clone('library', before.library.repository)
  const core = clone('core', before.repository)
  const commits = [before.library.commit, libraryIn(before.library.repository, git(core, ['show', 'refs/heads/main:Cargo.toml']))]
  const versions = commits.map(commit => readVersions(library, commit, crates))
  versions.forEach((found, i) => {
    if (!Object.values(found).some(Boolean)) throw new Error(`no version could be read at ${commits[i]}.`)
  })
  const [ours, newest] = commits.map((commit, i) => ({versions: versions[i], named: readNamed(library, commit)}))
  ours.named.push(...patchFiles(LIBRARY_PATCHES).flatMap(path => idsInPatch(readFileSync(path, 'utf8'))))
  const open = findOpen(advisories, ours, newest)
  console.log(`engine: ${advisories.length} advisories, and ${open.length} without a fix in our version and Sable’s newest`)
  if (!open.length) return
  if (process.argv.includes('--dry-run')) return open.forEach(advisory => console.log(describe(advisory, ours)))
  gh(['label', 'create', LABEL, '--repo', RELEASES, '--color', 'b60205', '--description', 'A published security fix to take into the engine', '--force'])
  const known = pages(`repos/${RELEASES}/issues?state=all&per_page=100&labels=${encodeURIComponent(LABEL)}`).filter(({user}) => user?.login === 'github-actions[bot]').map(({body}) => idOfIssue(body))
  for (const advisory of open.filter(({id}) => !known.includes(id))) {
    gh(['api', '--silent', '--method', 'POST', `repos/${RELEASES}/issues`, '--input', '-'], JSON.stringify({...describe(advisory, ours), labels: [LABEL]}))
  }
})

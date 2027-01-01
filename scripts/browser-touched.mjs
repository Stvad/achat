#!/usr/bin/env node
// Writes scripts/browser/touched.json: which files of achat each scenario with `everyFewHours` is about, by what ran in its pages. A change to
// such a file has it run for that change (scripts/browser/selection.mjs). From a run of .github/workflows/browser-touched.yml, which records it:
//   gh workflow run browser-touched.yml, and once it's done: node scripts/browser-touched.mjs <run>
import {execFileSync} from 'node:child_process'
import {mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {SourceMap} from 'node:module'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import ts from 'typescript'
import {whyRare} from './browser/selection.mjs'

/** What more scenarios of the usual check run is no news about one that's left to the round: they'd notice. */
const FEW = 3

/**
 * By file, the scenarios among `rare` that run a piece of it which hardly any other does.
 * `recorded` has by scenario, file of the build and function (`start-end`) what never ran in it, if that's sure (scripts/browser/touched.mjs).
 * Where it isn't, a usual scenario doesn't count, and one of `rare` may have run anything.
 * `originOf` says which file of ours a place in the build is from, or null.
 * `seen` are the files that ran at all.
 */
export const linksOf = (recorded, rare, originOf) => {
  const seen = new Set()
  const runs = new Map()
  for (const [scenario, files] of Object.entries(recorded)) for (const [file, functions] of Object.entries(files)) for (const [name, {idle, unsure}] of Object.entries(functions)) {
    const key = `${file} ${name}`
    if (!runs.has(key)) runs.set(key, [])
    runs.get(key).push({scenario, idle, unsure})
  }
  const links = {}
  for (const [key, all] of runs) {
    const [file, span] = key.split(' ')
    const [start, end] = span.split('-').map(Number)
    const cuts = [...new Set([start, ...all.flatMap(({idle}) => idle?.flat() ?? [])])].filter(at => at < end)
    for (const at of cuts) {
      // Of each piece, because the outermost function is a whole file of the build, of many of ours.
      const origin = originOf(file, at)
      if (!origin) continue
      seen.add(origin)
      const ran = ({idle}) => !!idle && !idle.some(([from, to]) => at >= from && at < to)
      if (all.filter(one => !rare.includes(one.scenario) && ran(one)).length > FEW) continue
      for (const one of all) if (rare.includes(one.scenario) && (one.unsure || ran(one))) (links[origin] ??= new Set()).add(one.scenario)
    }
  }
  return {links, seen}
}

/** All of `ours`, the code of the app. `built` are those that are in the build, `elsewhere` those that run outside of a page. If it isn't known
 *  what runs one, it's left out, and then counts for none. `uncalled` do nothing unless a function of theirs is called: if none was, no
 *  scenario can notice them. A folder's index says which parts there are, and every scenario runs that. So it's
 *  about what the whole folder is about. */
export const filesOf = ({ours, links, seen, built, uncalled, elsewhere}) => Object.fromEntries(ours
  .filter(file => !elsewhere.has(file) && (seen.has(file) || uncalled.has(file) || !(built.has(file) || file.startsWith('public/')))) // none runs types
  .map(file => {
    const folder = /^(.+\/)index\.tsx?$/.exec(file)?.[1]
    const about = folder ? ours.filter(other => other.startsWith(folder)) : [file]
    return [file, [...new Set(about.flatMap(other => [...links[other] ?? []]))].sort()]
  }))

/** Whether a file of ours does nothing, and gives others nothing to go by, until one of its functions is called. A constant that it keeps to
 *  itself is for those. In doubt it isn't so. */
export const needsACall = (path, text) => {
  const isPlain = value => ts.isLiteralExpression(value) || (ts.isPrefixUnaryExpression(value) && ts.isLiteralExpression(value.operand))
  const isOnlyFor = (value, isExported) => !!value && (ts.isArrowFunction(value) || ts.isFunctionExpression(value) || (!isExported && isPlain(value)))
  return ts.createSourceFile(path, text, ts.ScriptTarget.Latest).statements.every(one => {
    if (ts.isImportDeclaration(one)) return !!one.importClause || one.moduleSpecifier.text.endsWith('.css')
    if (ts.isExportDeclaration(one)) return one.isTypeOnly
    if (ts.isVariableStatement(one)) return one.declarationList.declarations.every(({initializer}) => isOnlyFor(initializer, one.modifiers?.some(({kind}) => kind === ts.SyntaxKind.ExportKeyword)))
    return ts.isFunctionDeclaration(one) || ts.isTypeAliasDeclaration(one) || ts.isInterfaceDeclaration(one)
  })
}

/** By the names of each part's files, which have a hash of what's in them. With files of two builds, half of what ran would count as nothing. */
export const areOneBuild = parts => new Set(parts.map(names => [...names].sort().join())).size === 1

/** Of a build with source maps. */
const readBuild = folder => {
  const paths = readdirSync(join(folder, 'assets')).filter(name => name.endsWith('.js.map')).map(name => `/assets/${name.slice(0, -4)}`)
  const ownName = name => name?.replace(/^(\.\.\/)+/, '')
  const files = new Map(paths.map(path => {
    const map = new SourceMap(JSON.parse(readFileSync(join(folder, `${path}.map`), 'utf8')))
    const starts = [0, ...[...readFileSync(join(folder, path), 'utf8').matchAll(/\n/g)].map(({index}) => index + 1)]
    return [path, {map, starts}]
  }))
  return {
    paths,
    sourcesOf: path => files.get(path).map.payload.sources.map(ownName),
    originOf: (path, offset) => {
      if (path.startsWith('/sw')) return `public${path}` // which goes out as it is
      if (!files.has(path)) return null // a test's own stand-in for another version
      const {map, starts} = files.get(path)
      const line = starts.findLastIndex(start => start <= offset)
      return ownName(map.findEntry(line, offset - starts[line]).originalSource) ?? null
    },
  }
}

const readRecorded = folder => Object.fromEntries(readdirSync(folder).filter(name => name.endsWith('.json')).map(name => [name.slice(0, -5), JSON.parse(readFileSync(join(folder, name), 'utf8'))]))

/** `folder` has what the run's machines left, each in its own, and `commit` is what they recorded: a file that came later is unknown. */
export const write = (folder, commit) => {
  const parts = readdirSync(folder).map(name => join(folder, name))
  if (!areOneBuild(parts.map(part => readdirSync(join(part, 'assets'))))) throw new Error('The parts aren’t of the same build.')
  const build = readBuild(parts[0])
  const scenarios = readdirSync(new URL('browser/', import.meta.url)).flatMap(file => /^(.+)\.scenario\.mjs$/.exec(file)?.[1] ?? [])
  const rare = scenarios.filter(name => whyRare(readFileSync(new URL(`browser/${name}.scenario.mjs`, import.meta.url), 'utf8')))
  // Without those that are gone by now: what only they ran is what hardly any other runs.
  const recorded = Object.fromEntries(Object.entries(Object.assign({}, ...parts.map(readRecorded))).filter(([name]) => scenarios.includes(name)))
  const {links, seen} = linksOf(recorded, rare, build.originOf)
  const usedInPages = new Set(Object.values(recorded).flatMap(files => Object.keys(files)))
  const ours = execFileSync('git', ['ls-tree', '-r', '--name-only', commit, 'src', 'shared', 'public/sw', 'public/sw.js'], {encoding: 'utf8'}).trim().split('\n').filter(file => /\.(tsx?|js)$/.test(file) && !/\.(test|testing)\.tsx?$/.test(file))
  const uncalled = new Set(ours.filter(file => !file.startsWith('public/') && !seen.has(file) && needsACall(file, execFileSync('git', ['show', `${commit}:${file}`], {encoding: 'utf8'}))))
  const files = filesOf({ours, links, seen, uncalled, built: new Set(build.paths.flatMap(build.sourcesOf)), elsewhere: new Set(build.paths.filter(path => !usedInPages.has(path)).flatMap(build.sourcesOf))})
  // Hardly any runs nothing of its own, so something may have gone wrong. Then it always runs.
  const linked = new Set(Object.values(files).flat())
  const known = rare.filter(name => recorded[name] && linked.has(name))
  writeFileSync(new URL('browser/touched.json', import.meta.url), `${JSON.stringify({at: execFileSync('git', ['log', '-1', '--format=%cs', commit], {encoding: 'utf8'}).trim(), scenarios: known, files}, null, 1).replaceAll(/\[\n\s+([^\]]*?)\n\s+\]/g, (_, inner) => `[${inner.replaceAll(/\n\s+/g, ' ')}]`)}\n`)
  console.log(`${Object.keys(recorded).length} scenarios recorded, ${rare.length} are left to the round. ${Object.keys(files).length} of ${ours.length} files are known.${known.length < rare.length ? ` Not linked to anything, so they always run: ${rare.filter(name => !known.includes(name)).join(', ')}.` : ''}`)
}

if (import.meta.main) {
  const [run] = process.argv.slice(2)
  if (!/^\d+$/.test(run ?? '')) throw new Error('Which run? `gh run list --workflow browser-touched.yml` has its number.')
  const folder = mkdtempSync(join(tmpdir(), 'achat-touched-'))
  try {
    execFileSync('gh', ['run', 'download', run, '--dir', folder], {stdio: 'inherit'})
    const commit = JSON.parse(execFileSync('gh', ['run', 'view', run, '--json', 'headSha'], {encoding: 'utf8'})).headSha
    execFileSync('git', ['fetch', '--quiet', 'origin', commit])
    write(folder, commit)
  } finally {
    rmSync(folder, {recursive: true, force: true})
  }
}

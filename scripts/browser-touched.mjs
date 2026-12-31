#!/usr/bin/env node
// Writes scripts/browser/touched.json: which files of achat each scenario with `everyFewHours` is about, by what ran in its pages. A change to
// such a file has it run for that change (scripts/browser/selection.mjs). From a run of .github/workflows/browser-touched.yml, which records it:
//   gh workflow run browser-touched.yml, and once it's done: node scripts/browser-touched.mjs <run>
import {execFileSync} from 'node:child_process'
import {mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {SourceMap} from 'node:module'
import {tmpdir} from 'node:os'
import {dirname, join} from 'node:path'
import {whyRare} from './browser/selection.mjs'

/** What more scenarios of the usual check run is no news about one that's left to the round: they'd notice. */
const FEW = 3

/**
 * By file, the scenarios among `rare` that run a piece of it which hardly any other does.
 * `recorded` has by scenario, file of the build and function (`start-end`) what never ran in it (scripts/browser/touched.mjs).
 * `originOf` says which file of ours a place in the build is from, or null.
 */
export const linksOf = (recorded, rare, originOf) => {
  const [ran, seen] = [{}, new Set()]
  const runs = new Map()
  for (const [scenario, files] of Object.entries(recorded)) for (const [file, functions] of Object.entries(files)) for (const [name, without] of Object.entries(functions)) {
    const key = `${file} ${name}`
    if (!runs.has(key)) runs.set(key, [])
    runs.get(key).push({scenario, without})
  }
  const links = {}
  for (const [key, all] of runs) {
    const [file, span] = key.split(' ')
    const [start, end] = span.split('-').map(Number)
    const origin = originOf(file, start)
    if (!origin) continue
    seen.add(origin)
    for (const {scenario} of all) if (rare.includes(scenario)) (ran[origin] ??= new Set()).add(scenario)
    const cuts = [...new Set([start, ...all.flatMap(({without}) => without.flat())])].filter(at => at < end)
    for (const at of cuts) {
      const who = all.filter(({without}) => !without.some(([from, to]) => at >= from && at < to)).map(({scenario}) => scenario)
      if (who.filter(scenario => !rare.includes(scenario)).length <= FEW) who.filter(scenario => rare.includes(scenario)).forEach(scenario => (links[origin] ??= new Set()).add(scenario))
    }
  }
  return {links, ran, seen}
}

/** All of `ours`, the files of the app. Those that run outside of a page, or that nobody recorded, are left out, and then count for all. */
export const filesOf = ({ours, links, ran, seen, elsewhere, stylesheets}) => Object.fromEntries(ours.flatMap(file => {
  if (elsewhere.has(file) || (file.startsWith('public/') && !seen.has(file))) return []
  if (file.endsWith('.css')) {
    // How something looks shows wherever it's drawn. For one that's used by no component, that's everywhere.
    const users = stylesheets.get(file)
    return users?.every(user => seen.has(user)) ? [[file, [...new Set(users.flatMap(user => [...ran[user] ?? []]))].sort()]] : []
  }
  return [[file, [...links[file] ?? []].sort()]] // none for types, which are nowhere in the build
}))

/** Of a build with source maps. */
const readBuild = folder => {
  const paths = readdirSync(join(folder, 'assets')).filter(name => name.endsWith('.js.map')).map(name => `/assets/${name.slice(0, -4)}`)
  const maps = new Map(paths.map(path => [path, JSON.parse(readFileSync(join(folder, `${path}.map`), 'utf8'))]))
  const ownName = name => name?.replace(/^(\.\.\/)+/, '')
  const sourcesOf = path => maps.get(path).sources.map(ownName)
  const opened = new Map()
  const open = path => {
    if (!opened.has(path)) {
      const text = readFileSync(join(folder, path), 'utf8')
      const starts = [0]
      for (let at = text.indexOf('\n'); at >= 0; at = text.indexOf('\n', at + 1)) starts.push(at + 1)
      opened.set(path, {map: new SourceMap(maps.get(path)), starts})
    }
    return opened.get(path)
  }
  return {
    paths, sourcesOf,
    originOf: (path, offset) => {
      if (path.startsWith('/sw')) return `public${path}` // which goes out as it is
      if (!maps.has(path)) return null // a test's own stand-in for another version
      const {map, starts} = open(path)
      const line = starts.findLastIndex(start => start <= offset)
      return ownName(map.findEntry(line, offset - starts[line]).originalSource) ?? null
    },
  }
}

const readRecorded = folder => Object.fromEntries(readdirSync(folder).filter(name => name.endsWith('.json')).map(name => [name.slice(0, -5), JSON.parse(readFileSync(join(folder, name), 'utf8'))]))

/** `folder` has what the run's machines left, each in its own. */
export const write = folder => {
  const parts = readdirSync(folder).map(name => join(folder, name))
  const recorded = Object.assign({}, ...parts.map(readRecorded))
  // A name has a hash of what's in the file. With files of two builds, half of what ran would count as nothing.
  const [names, ...others] = parts.map(part => readdirSync(join(part, 'assets')).sort().join())
  if (others.some(other => other !== names)) throw new Error('The parts aren’t of the same build.')
  const build = readBuild(parts[0])
  const scenarios = readdirSync(new URL('browser/', import.meta.url)).flatMap(file => /^(.+)\.scenario\.mjs$/.exec(file)?.[1] ?? [])
  const rare = scenarios.filter(name => whyRare(readFileSync(new URL(`browser/${name}.scenario.mjs`, import.meta.url), 'utf8')))
  const {links, ran, seen} = linksOf(recorded, rare, build.originOf)
  const usedInPages = new Set(Object.values(recorded).flatMap(files => Object.keys(files)))
  const ours = execFileSync('git', ['ls-files', 'src', 'shared', 'public/sw', 'public/sw.js'], {encoding: 'utf8'}).trim().split('\n').filter(file => /\.(tsx?|js|css)$/.test(file) && !/\.(test|testing)\.tsx?$/.test(file))
  const stylesheets = new Map()
  for (const file of ours.filter(name => !name.endsWith('.css'))) for (const [, name] of readFileSync(file, 'utf8').matchAll(/^import '(\.[^']+\.css)'/gm)) {
    const sheet = join(dirname(file), name)
    stylesheets.set(sheet, [...stylesheets.get(sheet) ?? [], file])
  }
  const files = filesOf({ours, links, ran, seen, stylesheets, elsewhere: new Set(build.paths.filter(path => !usedInPages.has(path)).flatMap(build.sourcesOf))})
  // Hardly any runs nothing of its own, so something may have gone wrong. Then it always runs.
  const linked = new Set(Object.values(files).flat())
  const known = rare.filter(name => recorded[name] && linked.has(name))
  writeFileSync(new URL('browser/touched.json', import.meta.url), `${JSON.stringify({at: new Date().toISOString().slice(0, 10), scenarios: known, files}, null, 1).replaceAll(/\[\n\s+([^\]]*?)\n\s+\]/g, (_, inner) => `[${inner.replaceAll(/\n\s+/g, ' ')}]`)}\n`)
  console.log(`${Object.keys(recorded).length} scenarios recorded, ${rare.length} are left to the round. ${Object.keys(files).length} of ${ours.length} files are known.${known.length < rare.length ? ` Not linked to anything, so they always run: ${rare.filter(name => !known.includes(name)).join(', ')}.` : ''}`)
}

if (import.meta.main) {
  const [run] = process.argv.slice(2)
  if (!/^\d+$/.test(run ?? '')) throw new Error('Which run? `gh run list --workflow browser-touched.yml` has its number.')
  const folder = mkdtempSync(join(tmpdir(), 'achat-touched-'))
  try {
    execFileSync('gh', ['run', 'download', run, '--dir', folder], {stdio: 'inherit'})
    write(folder)
  } finally {
    rmSync(folder, {recursive: true, force: true})
  }
}

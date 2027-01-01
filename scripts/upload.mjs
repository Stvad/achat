#!/usr/bin/env node
// Uploads what `pnpm release` left in dist/ and out/, and sees that it's there. It runs none of that,
// because the key that deploys is on this machine.
import {execFileSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {dirname, join, resolve} from 'node:path'
import {packedIn, readPacked} from './packed.mjs'

export const APP = 'https://achat.vlad-ccc.workers.dev'

const sha256 = bytes => createHash('sha256').update(bytes).digest('hex')
const get = async (url, minutes = 2) => {
  const response = await fetch(url, {signal: AbortSignal.timeout(minutes * 60_000)})
  if (!response.ok) throw new Error(`${url} answered ${response.status}`)
  return Buffer.from(await response.arrayBuffer())
}

/** Puts a file in .local/, unless it's there, and returns where. From the first of `urls` that has
 *  the right one. */
export const obtain = async ({path, sha256: hash}, urls) => {
  if (!/^\w[\w.-]*(\/\w[\w.-]*)*$/.test(path)) throw new Error(`Not a path: ${path}`)
  const file = join('.local', path)
  if (existsSync(file) && sha256(readFileSync(file)) === hash) return file
  const problems = []
  for (const url of urls) {
    const bytes = await get(url, 10).catch(error => void problems.push(`${url}: ${error.message}`)) // a slow line is shared by several
    if (!bytes) continue
    if (sha256(bytes) !== hash) {
      problems.push(`${url} has something else`)
      continue
    }
    mkdirSync(dirname(file), {recursive: true})
    writeFileSync(`${file}.part`, bytes)
    renameSync(`${file}.part`, file)
    return file
  }
  throw new Error(`Nobody has the right ${path}. ${problems.join('. ')}`)
}

const AT_ONCE = 8
/** `obtain` for many files. `use` gets each with where it is. */
export const obtainAll = async (files, urlsOf, use = () => {}) => {
  const waiting = files.values() // which all of them take from
  await Promise.all(Array.from({length: AT_ONCE}, async () => {
    for (const file of waiting) use(file, await obtain(file, urlsOf(file)))
  }))
}

/** What's missing from the live app, or null. */
export const findMissing = async (app, version, downloads, folder = 'dist') => {
  if ((await get(`${app}/version.txt?${Date.now()}`)).toString().trim() !== version) return 'the new version'
  for (const {path} of downloads) {
    const {ok, headers} = await fetch(`${app}/${path}`, {method: 'HEAD', signal: AbortSignal.timeout(20_000)})
    if (!ok || headers.get('content-type')?.startsWith('text/html')) return path
  }
  // Only Cloudflare itself shows whether what was packed comes out again as it was.
  for (const name of packedIn(folder)) {
    const problem = await get(`${app}/assets/${name}`).then(came => !came.equals(readPacked(folder, name)) && 'something else came', error => error.message)
    if (problem) return `assets/${name}, as it was built (${problem})`
  }
  return null
}

// Wrangler can be told in there to run programs, which would be beside the key.
const KNOWN_SETTINGS = ['$schema', 'name', 'main', 'compatibility_date', 'assets', 'vars', 'd1_databases', 'triggers', 'workers_dev', 'preview_urls']
const checkSettings = () => {
  const withoutComments = readFileSync('wrangler.jsonc', 'utf8').replace(/("(?:\\.|[^"\\])*")|\/\/.*|\/\*[^]*?\*\//g, '$1')
  const unknown = Object.keys(JSON.parse(withoutComments)).filter(name => !KNOWN_SETTINGS.includes(name))
  if (unknown.length) throw new Error(`Not deploying: wrangler.jsonc has settings that scripts/upload.mjs doesn’t know (${unknown.join(', ')}).`)
}

const MIGRATIONS = 'worker/migrations'
/** A new folder with only what Wrangler needs. It obeys files that it finds where it runs: a `.env`
 *  can name another address to send the key to. */
const setApart = () => {
  const linked = readdirSync(MIGRATIONS, {withFileTypes: true}).filter(entry => !entry.isFile())
  if (linked.length) throw new Error(`Not deploying: these migrations aren’t plain files: ${linked.map(({name}) => name).join(', ')}`)
  const folder = mkdtempSync(join(tmpdir(), 'achat-upload-'))
  for (const path of ['wrangler.jsonc', 'dist', 'out/index.js', MIGRATIONS]) cpSync(path, join(folder, path), {recursive: true})
  return folder
}

export const upload = async (wrangler = 'node_modules/.bin/wrangler', app = APP) => {
  checkSettings()
  const downloads = JSON.parse(readFileSync('out/downloads.json', 'utf8'))
  // The live app usually has them already, from the last deploy.
  await obtainAll(downloads, ({path, url}) => [`${app}/${path}`, url], ({path}, file) => cpSync(file, join('dist', path)))
  const folder = setApart()
  const run = (...args) => execFileSync(resolve(wrangler), [...args, '--config', 'wrangler.jsonc'],
    {cwd: folder, stdio: 'inherit', env: {...process.env, CI: '1'}}) // or it asks, and goes on after a no as if it had been a yes
  try {
    // First, because the new version expects it. So a migration must not break the version before it.
    run('d1', 'migrations', 'apply', 'DB', '--remote')
    run('deploy', 'out/index.js', '--no-bundle')
  } finally {
    rmSync(folder, {recursive: true})
  }

  const version = readFileSync('dist/version.txt', 'utf8').trim()
  const deadline = Date.now() + 60_000 // it takes a moment to reach everywhere
  for (;;) {
    const missing = await findMissing(app, version, downloads).catch(error => error.message)
    if (!missing) return
    if (Date.now() > deadline) throw new Error(`After the upload, this is missing from ${app}: ${missing}. The new version can be live all the same: then revert it.`)
    await new Promise(resolve => setTimeout(resolve, 5000))
  }
}

if (import.meta.main) await upload(process.argv[2], process.argv[3])

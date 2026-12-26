#!/usr/bin/env node
// Uploads what `pnpm release` left in dist/ and out/, and sees that it's there. It runs none of that,
// because the key that deploys is on this machine.
import {execFileSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {cpSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync} from 'node:fs'
import {dirname, join} from 'node:path'

const APP = 'https://achat.vlad-ccc.workers.dev'

const sha256 = bytes => createHash('sha256').update(bytes).digest('hex')
const get = async url => {
  const response = await fetch(url, {signal: AbortSignal.timeout(120_000)})
  if (!response.ok) throw new Error(`${url} answered ${response.status}`)
  return Buffer.from(await response.arrayBuffer())
}

/** Puts a file in .local/, unless it's there, and returns where. From the first of `urls` that has
 *  the right one. */
export const obtain = async ({path, sha256: hash}, urls) => {
  if (!/^\w[\w.-]*(\/\w[\w.-]*)*$/.test(path)) throw new Error(`Not a path: ${path}`)
  const file = join('.local', path)
  if (existsSync(file) && sha256(readFileSync(file)) === hash) return file
  for (const url of urls) {
    const bytes = await get(url).catch(() => null)
    if (!bytes || sha256(bytes) !== hash) continue
    mkdirSync(dirname(file), {recursive: true})
    writeFileSync(`${file}.part`, bytes)
    renameSync(`${file}.part`, file)
    return file
  }
  throw new Error(`Nobody has the right ${path}: ${urls.join(', ')}`)
}

/** What's missing from the live app, or null. An unknown address gets the app's page, not an error. */
export const findMissing = async (app, version, downloads) => {
  if ((await get(`${app}/version.txt?${Date.now()}`)).toString().trim() !== version) return 'the new version'
  for (const {path} of downloads) {
    const {ok, headers} = await fetch(`${app}/${path}`, {method: 'HEAD', signal: AbortSignal.timeout(20_000)})
    if (!ok || headers.get('content-type')?.startsWith('text/html')) return path
  }
  return null
}

// Wrangler can be told in there to run programs, which would be beside the key.
const KNOWN_SETTINGS = ['$schema', 'name', 'main', 'compatibility_date', 'assets', 'd1_databases', 'triggers', 'workers_dev', 'preview_urls']
const checkSettings = () => {
  const withoutComments = readFileSync('wrangler.jsonc', 'utf8').replace(/("(?:\\.|[^"\\])*")|\/\/.*|\/\*[^]*?\*\//g, '$1')
  const unknown = Object.keys(JSON.parse(withoutComments)).filter(name => !KNOWN_SETTINGS.includes(name))
  if (unknown.length) throw new Error(`Not deploying: wrangler.jsonc has settings that scripts/upload.mjs doesn’t know (${unknown.join(', ')}).`)
}

export const upload = async (wrangler = 'node_modules/.bin/wrangler', app = APP) => {
  checkSettings()
  const downloads = JSON.parse(readFileSync('out/downloads.json', 'utf8'))
  // The live app usually has them already, from the last deploy.
  for (const download of downloads) cpSync(await obtain(download, [`${app}/${download.path}`, download.url]), join('dist', download.path))
  // First, because the new version expects it. So a migration must not break the version before it.
  execFileSync(wrangler, ['d1', 'migrations', 'apply', 'DB', '--remote', '--config', 'wrangler.jsonc'],
    {stdio: 'inherit', env: {...process.env, CI: '1'}}) // or it asks, and goes on after a no as if it had been a yes
  execFileSync(wrangler, ['deploy', 'out/index.js', '--no-bundle', '--config', 'wrangler.jsonc'], {stdio: 'inherit'})

  const version = readFileSync('dist/version.txt', 'utf8').trim()
  const deadline = Date.now() + 60_000 // it takes a moment to reach everywhere
  for (;;) {
    const missing = await findMissing(app, version, downloads).catch(error => error.message)
    if (!missing) return
    if (Date.now() > deadline) throw new Error(`After the upload, this is missing from ${app}: ${missing}`)
    await new Promise(resolve => setTimeout(resolve, 5000))
  }
}

if (import.meta.main) await upload(process.argv[2], process.argv[3])

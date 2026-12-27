#!/usr/bin/env node
// Which devices may merge with a passkey, from the owner's Mac:
//   pnpm merge:device            shows a link that lets one device in, and a QR code of it for a phone
//   pnpm merge:device --remove   takes one out, also when none is left that could
// It writes to the Worker's database with the Mac's own login at Cloudflare. No key lets others do this.
import {execFileSync} from 'node:child_process'
import {createHash, randomBytes} from 'node:crypto'
import {parseArgs} from 'node:util'
import {unstable_readConfig as readConfig} from 'wrangler'
import {openPrompts} from './prompts.mjs'
import {qrCode} from './qr.mjs'

const MINUTE = 60_000
const text = value => `'${value.replaceAll("'", "''")}'`

/** `run` takes SQL and returns the rows. */
export const invite = (run, page, now) => {
  const code = randomBytes(32).toString('base64url')
  run(`INSERT INTO merge_invitations (hash, until) VALUES (${text(createHash('sha256').update(code).digest('base64url'))}, ${now + 10 * MINUTE})`)
  return `${page}add#${code}`
}
/** Whether the page for merging is at its address. Whatever else is there would get the code. */
export const isThere = async (page, ask = fetch) => {
  const response = await ask(`${page}devices`).catch(() => null)
  return response?.ok === true && (await response.text()).includes('<title>Merge into achat</title>')
}
export const list = run => run('SELECT id, name, added_at FROM merge_passkeys ORDER BY added_at, id')
/** And all invitations: it may have made one. */
export const remove = (run, id) => void run(`DELETE FROM merge_passkeys WHERE id = ${text(id)}; DELETE FROM merge_invitations`)

/** `where`: which database, as Wrangler is told. */
export const runIn = (...where) => sql => JSON.parse(execFileSync('node_modules/.bin/wrangler', ['d1', 'execute', 'DB', ...where, '--json', '--command', sql],
  {encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'], env: {...process.env, CI: '1'}}))[0].results
const atCloudflare = runIn('--remote')

const removeOne = async () => {
  const devices = list(atCloudflare)
  if (!devices.length) return console.log('No device may merge.')
  devices.forEach(({name, added_at: at}, i) => console.log(`${i + 1}  ${name}, since ${new Date(at).toLocaleString()}`))
  const {ask, close} = openPrompts()
  const chosen = devices[Number(await ask('Which one to remove? Its number')) - 1]
  close()
  if (!chosen) throw new Error('Nothing was removed: there’s no such number.')
  remove(atCloudflare, chosen.id)
  console.log(`${chosen.name} can no longer merge.`)
}

const main = async () => {
  if (parseArgs({options: {remove: {type: 'boolean'}}}).values.remove) return removeOne()
  const page = readConfig({config: 'wrangler.jsonc'}).vars.MERGE_PAGE
  if (!page) throw new Error('There’s no page for merging yet: MERGE_PAGE isn’t set in wrangler.jsonc.')
  if (!await isThere(page)) throw new Error(`The page for merging isn’t at ${page} yet: docs/asking-claude.md says how to put it there.`)
  const link = invite(atCloudflare, page, Date.now())
  const code = qrCode(link)
  console.log([
    code && `For a phone, point its camera at this:\n\n${code}`,
    `${code ? 'For this Mac, open this' : 'Open this on the device that should merge'}:\n\n  ${link}`,
    'It works once, within ten minutes. Whoever has it can let themselves in, so don’t send it through a chat.\n'
      + 'A passkey kept in Google’s Password Manager works on an Android phone and in Chrome on this Mac, so once is enough for both. The same goes for iCloud’s Passwords on Apple’s devices.',
  ].filter(Boolean).join('\n\n'))
}

if (import.meta.main) await main().catch(error => {
  console.error(error.message)
  process.exit(1)
})

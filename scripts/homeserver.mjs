// A throwaway Synapse on localhost for tests: no other servers, no rate limits, data in a temp
// folder that is deleted on stop. Installed once into .local/ with uv.
import {execFileSync, spawn} from 'node:child_process'
import {randomBytes} from 'node:crypto'
import {cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync} from 'node:fs'
import {createServer} from 'node:net'
import {tmpdir} from 'node:os'
import {join} from 'node:path'

const VERSION = '1.167.1'
/** What Synapse needs is taken as it was then, or a new version of any of it could stop all tests. Move it along with VERSION. */
const AS_OF = '2026-12-27T00:00:00Z'
const VENV = `.local/synapse-${VERSION}`

/** All below those that systems give to outgoing connections, which could take one before a slow server
 *  has started. The browser test takes over 80. */
const [FIRST, RANGES, RANGE] = [20_000, 60, 200]

/** A server that listens there, or null if something else does. */
const listenOn = port =>
  new Promise(resolve => {
    const server = createServer().once('error', () => resolve(null)).listen(port, '127.0.0.1', () => resolve(server))
  })
const isFree = async port => {
  const server = await listenOn(port)
  return server !== null && new Promise(resolve => server.close(() => resolve(true)))
}

/** Takes a range that no other run has, by listening on its first port until this process ends. Asking
 *  whether a port is free isn't enough: another run's server may take a while to start there. */
const takeRange = async () => {
  for (let i = 0; i < RANGES; i++) {
    const first = FIRST + ((process.pid + i) % RANGES) * RANGE
    const held = await listenOn(first)
    if (!held) continue
    held.unref()
    return Array.from({length: RANGE - 1}, (_, j) => first + 1 + j)
  }
  throw new Error('Other test runs have taken all the ports. Do some of them hang?')
}

let range = null
/** Never the same one twice, here or in another run. */
export const freePort = async () => {
  for (;;) {
    const mine = range ??= takeRange() // asked for by several at once
    const port = (await mine).shift()
    if (port === undefined) {
      if (range === mine) range = null
    } else if (await isFree(port)) return port
  }
}

// Tests that run side by side may both get here first, so each installs into a folder of its own,
// which gets its name once it's complete.
const install = () => {
  if (existsSync(VENV)) return
  mkdirSync('.local', {recursive: true})
  const own = mkdtempSync(`${VENV}-`)
  try {
    execFileSync('uv', ['venv', '--quiet', '--clear', '--python', '3.12', own], {stdio: 'inherit'})
    execFileSync('uv', ['pip', 'install', '--quiet', '--python', join(own, 'bin/python'), '--exclude-newer', AS_OF, `matrix-synapse==${VERSION}`], {stdio: 'inherit'})
    renameSync(own, VENV)
  } catch (error) {
    rmSync(own, {recursive: true, force: true})
    if (!existsSync(VENV)) throw error // otherwise another was sooner
  }
}

const DATABASE = 'homeserver.db'
const SOCKET = 'server.sock'
const MEDIA = 'media'
const unlimited = {per_second: 1000, burst_count: 1000}
const RESOURCES = [{names: ['client', 'media']}]
const settings = (port, socket) => ({
  server_name: 'localhost',
  listeners: [
    {port, type: 'http', bind_addresses: ['127.0.0.1'], resources: RESOURCES},
    ...(socket ? [{path: socket, type: 'http', resources: RESOURCES}] : []),
  ],
  database: {name: 'sqlite3', args: {database: DATABASE}},
  media_store_path: MEDIA,
  signing_key: `ed25519 a_test ${randomBytes(32).toString('base64').replace('=', '')}`,
  log_config: 'log.yaml',
  macaroon_secret_key: 'test',
  form_secret: 'test',
  report_stats: false,
  trusted_key_servers: [],
  // The one server that it looks for, and nobody can ever have a server of that name.
  federation_domain_whitelist: ['nowhere.invalid'],
  enable_registration: true,
  enable_registration_without_verification: true,
  bcrypt_rounds: 4, // the usual 12 were most of the work of a sign-in
  rc_message: unlimited,
  rc_registration: unlimited,
  rc_room_creation: unlimited,
  rc_joins: {local: unlimited},
  rc_invites: {per_room: unlimited, per_user: unlimited, per_issuer: unlimited},
  rc_login: {address: unlimited, account: unlimited, failed_attempts: unlimited},
  background_updates: {sleep_enabled: false},
})

const LOG = {
  version: 1,
  handlers: {console: {class: 'logging.StreamHandler', stream: 'ext://sys.stdout'}},
  loggers: {'synapse.storage.background_updates': {level: 'INFO'}},
  root: {level: 'WARNING', handlers: ['console']},
}

/** Synapse, with nothing that waits for the disk: a machine that loses power may lose all of it. On GitHub's machines that was a quarter of its time. */
const SYNAPSE = `
from synapse.storage.engines.sqlite import Sqlite3Engine
as_usual = Sqlite3Engine.on_new_connection
def on_new_connection(self, db_conn):
    as_usual(self, db_conn)
    db_conn.execute('PRAGMA synchronous = OFF')
Sqlite3Engine.on_new_connection = on_new_connection
from synapse.app.homeserver import main
main()`

/** Runs Python code in `dir` until our end of its input closes. The system does that however we end,
 *  so neither a process nor its folder is left behind. */
export const runInFolder = (python, dir, code, args = []) => {
  const child = spawn(python, ['-c', `
import os, shutil, threading
def follow(dir):
    while os.read(0, 4096): pass  # sys.stdin would keep Python from ending by itself
    for _ in range(9): # the database may still be writing
        if os.path.exists(dir): shutil.rmtree(dir, ignore_errors=True)
    os._exit(0)
threading.Thread(target=follow, args=[os.getcwd()], daemon=True).start()
${code}`, ...args], {cwd: dir, stdio: 'pipe'})
  child.once('exit', () => rmSync(dir, {recursive: true, force: true})) // if it ended by itself
  return child
}

const CONFIG = 'homeserver.yaml'

/** `more` is added to its settings. `from` is a folder that `save` made: it begins with a copy of what's in there.
 *  With `hasFile`, `socket` is a file that leads to the same server as `url`. There, a request has to say itself whom it's from, as from a proxy (`X-Forwarded-For`). */
export const startHomeserver = async (more = {}, {from, hasFile = false} = {}) => {
  install()
  const dir = mkdtempSync(join(tmpdir(), 'achat-synapse-'))
  const port = await freePort()
  const socket = hasFile ? join(dir, SOCKET) : null
  if (from) cpSync(from, dir, {recursive: true})
  const before = from && {signing_key: JSON.parse(readFileSync(join(from, CONFIG), 'utf8')).signing_key}
  // JSON is YAML too.
  writeFileSync(join(dir, CONFIG), JSON.stringify({...settings(port, socket), ...before, ...more}))
  writeFileSync(join(dir, 'log.yaml'), JSON.stringify(LOG))
  const server = runInFolder(join(process.cwd(), VENV, 'bin/python'), dir, SYNAPSE, ['--config-path', CONFIG])
  let log = ''
  server.stdout.on('data', chunk => (log += chunk))
  server.stderr.on('data', chunk => (log += chunk))
  const url = `http://localhost:${port}`
  const stop = () => server.stdin.end()
  /** Copies all it has into `folder`, while it goes on. */
  const save = folder => {
    mkdirSync(folder, {recursive: true})
    execFileSync(join(VENV, 'bin/python'), ['-c', 'import sqlite3, sys; sqlite3.connect(sys.argv[1]).backup(sqlite3.connect(sys.argv[2]))', join(dir, DATABASE), join(folder, DATABASE)])
    if (existsSync(join(dir, MEDIA))) cpSync(join(dir, MEDIA), join(folder, MEDIA), {recursive: true})
    cpSync(join(dir, CONFIG), join(folder, CONFIG))
  }
  // A new Synapse first fills its own tables. Until then it answers a sync with an error once an
  // invitation was declined, and its user directory finds nobody.
  const isReady = () => log.includes('No more background updates to do') && fetch(`${url}/_matrix/client/versions`, {signal: AbortSignal.timeout(5000)}).then(r => r.ok, () => false)
  let ended = false
  server.once('exit', () => { ended = true })
  for (const deadline = Date.now() + 60_000; Date.now() < deadline && !ended;) {
    if (await isReady()) return {url, socket, stop, save}
    await new Promise(resolve => setTimeout(resolve, 100))
  }
  stop()
  throw new Error(`Synapse didn’t start:\n${log.slice(-3000)}`)
}

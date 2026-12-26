// A throwaway Synapse on localhost for tests: no federation, no rate limits, data in a temp
// folder that is deleted on stop. Installed once into .local/ with uv.
import {execFileSync, spawn} from 'node:child_process'
import {appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync} from 'node:fs'
import {createServer} from 'node:net'
import {tmpdir} from 'node:os'
import {join} from 'node:path'

const VERSION = '1.167.1'
const VENV = `.local/synapse-${VERSION}`

export const freePort = () =>
  new Promise(resolve => {
    const server = createServer().listen(0, '127.0.0.1', () => {
      const {port} = server.address()
      server.close(() => resolve(port))
    })
  })

// Tests that run side by side may both get here first, so each installs into a folder of its own,
// which gets its name once it's complete.
const install = () => {
  if (existsSync(VENV)) return
  mkdirSync('.local', {recursive: true})
  const own = mkdtempSync(`${VENV}-`)
  try {
    execFileSync('uv', ['venv', '--quiet', '--clear', '--python', '3.12', own], {stdio: 'inherit'})
    execFileSync('uv', ['pip', 'install', '--quiet', '--python', join(own, 'bin/python'), `matrix-synapse==${VERSION}`], {stdio: 'inherit'})
    renameSync(own, VENV)
  } catch (error) {
    rmSync(own, {recursive: true, force: true})
    if (!existsSync(VENV)) throw error // otherwise another was sooner
  }
}

class PortTaken extends Error {}

const start = async (extraConfig, port) => {
  const dir = mkdtempSync(join(tmpdir(), 'achat-synapse-'))
  const config = join(dir, 'homeserver.yaml')
  const executable = join(process.cwd(), VENV, 'bin/python')
  execFileSync(executable, ['-m', 'synapse.app.homeserver', '--server-name', 'localhost', '--config-path', config,
    '--data-directory', dir, '--generate-config', '--report-stats', 'no'], {cwd: dir, stdio: 'pipe'})
  const unlimited = '{per_second: 1000, burst_count: 1000}'
  appendFileSync(config, `
listeners: [{port: ${port}, type: http, bind_addresses: ['127.0.0.1'], resources: [{names: [client, media]}]}]
trusted_key_servers: []
federation_domain_whitelist: []
enable_registration: true
enable_registration_without_verification: true
rc_message: ${unlimited}
rc_registration: ${unlimited}
rc_joins: {local: ${unlimited}}
rc_invites: {per_room: ${unlimited}, per_user: ${unlimited}, per_issuer: ${unlimited}}
background_updates: {sleep_enabled: false}
rc_login: {address: ${unlimited}, account: ${unlimited}, failed_attempts: ${unlimited}}
${extraConfig}
`)
  const server = spawn(executable, ['-m', 'synapse.app.homeserver', '--config-path', config], {cwd: dir, stdio: 'pipe'})
  let log = ''
  server.stdout.on('data', chunk => (log += chunk))
  server.stderr.on('data', chunk => (log += chunk))
  const url = `http://localhost:${port}`
  const stop = () => {
    server.kill()
    rmSync(dir, {recursive: true, force: true})
  }
  const file = join(dir, 'homeserver.log')
  // A new Synapse first fills its own tables. Until then it answers a sync with an error once an
  // invitation was declined, and its user directory finds nobody.
  const isReady = async () => existsSync(file) && readFileSync(file, 'utf8').includes('No more background updates to do')
    && fetch(`${url}/_matrix/client/versions`).then(r => r.ok, () => false)
  for (let i = 0; i < 120; i++) {
    if (server.exitCode !== null) break
    if (await isReady()) return {url, stop}
    await new Promise(resolve => setTimeout(resolve, 250))
  }
  if (existsSync(file)) log += readFileSync(file, 'utf8')
  stop()
  throw new (/Address already in use/.test(log) ? PortTaken : Error)(`Synapse didn’t start:\n${log.slice(-3000)}`)
}

/** `extraConfig` is YAML added to the end of homeserver.yaml. */
export const startHomeserver = async (extraConfig = '', pickPort = freePort) => {
  install()
  for (let attempt = 1; ; attempt++) {
    try {
      return await start(extraConfig, await pickPort())
    } catch (error) {
      // Synapse takes seconds to get to its port, and any program can be given it meanwhile.
      if (!(error instanceof PortTaken) || attempt === 3) throw error
    }
  }
}

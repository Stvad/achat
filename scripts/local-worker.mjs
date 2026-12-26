// The real Worker and its database on this machine, under `wrangler dev`.
import {execFileSync, spawn} from 'node:child_process'
import {mkdtempSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {freePort} from './homeserver.mjs'

const PATIENCE = process.env.CI ? 4 : 1

export const until = async (what, check, ms = 15_000) => {
  const deadline = Date.now() + ms * PATIENCE
  for (;;) {
    const value = await check()
    if (value) return value
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${what}`)
    await new Promise(resolve => setTimeout(resolve, 100))
  }
}

/** `port` is chosen by the caller, because others have to know the address before the Worker starts. */
export const startWorker = async (port, secrets) => {
  const dir = mkdtempSync(join(tmpdir(), 'achat-worker-'))
  const env = {...process.env, CI: '1', WRANGLER_SEND_METRICS: 'false'}
  const local = ['--local', '--persist-to', dir]
  const file = join(dir, 'secrets.env')
  writeFileSync(file, Object.entries(secrets).map(([name, value]) => `${name}='${value}'\n`).join(''))
  execFileSync('node_modules/.bin/wrangler', ['d1', 'migrations', 'apply', 'DB', ...local], {env, stdio: 'pipe'})
  const child = spawn('node_modules/.bin/wrangler', ['dev', ...local, '--ip', '127.0.0.1', '--port', port, '--inspector-port', await freePort(),
    '--env-file', file, '--show-interactive-dev-session=false'], {env, stdio: ['ignore', 'pipe', 'pipe']})
  let log = ''
  child.stdout.on('data', chunk => (log += chunk))
  child.stderr.on('data', chunk => (log += chunk))
  const stop = () => {
    child.kill()
    rmSync(dir, {recursive: true, force: true})
  }
  const url = `http://127.0.0.1:${port}`
  await until('wrangler dev', () => {
    if (child.exitCode !== null) throw new Error('wrangler dev stopped')
    return fetch(`${url}/push/key`).then(response => response.ok, () => false)
  }).catch(error => {
    stop()
    throw new Error(`${error.message}\n${log}`)
  })
  return {url, stop, log: () => log}
}

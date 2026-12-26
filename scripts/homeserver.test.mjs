// @vitest-environment node
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {existsSync, mkdtempSync} from 'node:fs'
import {createServer} from 'node:net'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {expect, it, vi} from 'vitest'
import {freePort, runInFolder} from './homeserver.mjs'

const aRun = () => {
  vi.resetModules()
  return import('./homeserver.mjs')
}

it('gives ports that nothing else takes before a slow server has started', async () => {
  const first = await freePort()
  const taken = createServer()
  await new Promise(resolve => taken.listen(first + 1, '127.0.0.1', resolve))
  try {
    const more = await Promise.all([freePort(), freePort(), freePort()])
    expect(new Set([first, first + 1, ...more]).size).toBe(5)
    // Linux gives outgoing connections those from 32768 on, macOS those from 49152.
    expect(Math.max(...more)).toBeLessThan(32_768)
  } finally {
    taken.close()
  }
})

it('gives none that another run was given, though nothing listens there yet', async () => {
  // Both choose the same range, by the same process id.
  const [one, other] = [await aRun(), await aRun()]
  const given = [await one.freePort(), await other.freePort(), await one.freePort(), await other.freePort()]
  expect(new Set(given).size).toBe(4)
})

it('goes on in another range when its own is used up', async () => {
  const given = new Set()
  for (let i = 0; i < 450; i++) given.add(await freePort())
  expect(given.size).toBe(450)
})

it('leaves no server and no folder behind when the test is killed', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'achat-synapse-'))
  const test = spawn('node', ['--input-type=module', '-e', `
    import {runInFolder} from ${JSON.stringify(new URL('homeserver.mjs', import.meta.url).href)}
    runInFolder('python3', ${JSON.stringify(dir)}, 'import time; print(os.getpid(), flush=True); time.sleep(60)').stdout.pipe(process.stdout)`])
  const server = Number(await once(test.stdout, 'data'))
  expect(server).toBeGreaterThan(0)
  test.kill('SIGKILL')
  await vi.waitFor(() => {
    expect(() => process.kill(server, 0)).toThrow('ESRCH')
    expect(existsSync(dir)).toBe(false)
  }, 20_000)
}, 30_000)

it('ends with an error of its own, and takes its folder along, when it can’t start', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'achat-synapse-'))
  const [code] = await once(runInFolder('python3', dir, 'raise SystemExit("bad settings")'), 'exit')
  expect(code).toBe(1)
  expect(existsSync(dir)).toBe(false)
})

// That a busy server costs a test time and no failure.
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {mkdtempSync, rmSync} from 'node:fs'
import type {Socket} from 'node:net'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {expect, it, onTestFinished} from 'vitest'
import {connectThrough} from './throughFile.ts'

/** Has place for two who wait, and for a second does nothing but that. */
const BUSY = `
const server = require('node:net').createServer(() => {})
server.listen({path: process.argv[1], backlog: 2}, () => {
  process.stdout.write('listens')
  setTimeout(() => { for (const end = Date.now() + 1000; Date.now() < end;); }, 50)
})`

it('gets everybody in, also those a busy server had no place for at first', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'achat-file-'))
  const path = join(folder, 'server.sock')
  const server = spawn(process.execPath, ['-e', BUSY, path])
  onTestFinished(() => {
    server.kill()
    rmSync(folder, {recursive: true, force: true})
  })
  await once(server.stdout, 'data')
  await new Promise(resolve => setTimeout(resolve, 200)) // eslint-disable-line tests/no-waiting -- until it's busy, which it can't say
  const connect = (until?: number) => new Promise<Socket>((resolve, reject) => connectThrough(path, (error, socket) => (socket ? resolve(socket) : reject(error!)), until))
  const all = Array.from({length: 20}, () => connect())
  await expect(connect(0), 'there was place for all, so this tests nothing').rejects.toThrow(/ECONNREFUSED|EAGAIN/)
  const sockets = await Promise.all(all)
  expect(sockets.map(({readyState}) => readyState)).toEqual(Array(20).fill('open'))
  sockets.forEach(socket => socket.destroy())
})

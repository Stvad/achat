// That a busy server costs a test time and no failure.
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {mkdtempSync, rmSync} from 'node:fs'
import type {Socket} from 'node:net'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {expect, it, onTestFinished} from 'vitest'
import {connectThrough} from './throughFile.ts'

/** Has place for two who wait, and lets nobody in before it's told to. */
const BUSY = `
const {readSync, writeSync} = require('node:fs')
const server = require('node:net').createServer(() => {})
server.listen({path: process.argv[1], backlog: 2}, () => {
  writeSync(1, 'listens')
  readSync(0, Buffer.alloc(1))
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
  const connect = (until?: number) => new Promise<Socket>((resolve, reject) => connectThrough(path, (error, socket) => (socket ? resolve(socket) : reject(error!)), until))
  const all = Array.from({length: 20}, () => connect())
  await expect(connect(0), 'there was place for all, so this tests nothing').rejects.toThrow(/ECONNREFUSED|EAGAIN/)
  server.stdin.write('!')
  const sockets = await Promise.all(all)
  expect(sockets.map(({readyState}) => readyState)).toEqual(Array(20).fill('open'))
  sockets.forEach(socket => socket.destroy())
})

// @vitest-environment node
import {readdirSync, readFileSync} from 'node:fs'
import {DatabaseSync} from 'node:sqlite'
import {expect, it} from 'vitest'

const run = (db: DatabaseSync, file: string) => db.exec(readFileSync(`worker/migrations/${file}`, 'utf8'))

it('keeps what became of the requests from before it had a table of its own', () => {
  const db = new DatabaseSync(':memory:')
  for (const file of readdirSync('worker/migrations').sort().filter(name => name < '0006')) run(db, file)
  const add = db.prepare("INSERT INTO claude_runs (id, event_id, thread_id, asker, request, state, created_at, pull_number, reported, merged_sha, merged_at) VALUES (?, ?, 't', 'a', 'r', ?, 5, ?, ?, ?, ?)")
  add.run('one', '1', 'working', 12, 'sha-passed', null, null)
  add.run('two', '2', 'merged', 13, null, 'abc', 7)
  add.run('three', '3', 'failed', null, null, null, null)
  run(db, '0006_claude_proposals.sql')
  expect(db.prepare('SELECT number, run_id, state, reported, merged_sha, merged_at FROM claude_proposals').all()).toEqual([
    {number: 12, run_id: 'one', state: 'open', reported: 'sha-passed', merged_sha: null, merged_at: null},
    {number: 13, run_id: 'two', state: 'merged', reported: null, merged_sha: 'abc', merged_at: 7},
  ])
  expect(db.prepare('SELECT id, state, pull_number FROM claude_requests').all()).toEqual([
    {id: 'one', state: 'working', pull_number: 12}, {id: 'two', state: 'merged', pull_number: 13}, {id: 'three', state: 'failed', pull_number: null},
  ])
})

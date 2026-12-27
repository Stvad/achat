// @vitest-environment node
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {beforeEach, expect, it} from 'vitest'
import {hashOf, INVITED} from '../merge/door'
import {connectStore} from '../merge/store'
import {createTestDatabase} from '../worker/database.testing'
import {invite, isThere, list, remove} from './merge-device.mjs'

const NOW = Date.parse('2026-12-26')
let store, run
beforeEach(() => {
  const {db, rows} = createTestDatabase()
  store = connectStore(db)
  // As Wrangler does, it takes several at once.
  run = sql => (sql.startsWith('SELECT') ? rows(sql) : sql.split(';').forEach(one => void db.prepare(one).bind().run()))
})

it('makes a link that the page takes, for ten minutes', async () => {
  const [page, code] = invite(run, 'https://merge.example/', NOW).split('add#')
  expect([page, code]).toEqual(['https://merge.example/', expect.stringMatching(/^[\w-]{43}$/)])
  const hash = await hashOf(code)
  expect([await store.isInvited(hash, NOW + INVITED - 1), await store.isInvited(hash, NOW + INVITED)]).toEqual([true, false])
})

it('removes a device and all invitations', async () => {
  for (const id of ['one', 'it’s']) {
    const [, code] = invite(run, 'https://merge.example/', NOW).split('#')
    expect(await store.add({id, key: 'k', name: 'iPhone', added_at: NOW}, await hashOf(code))).toBe(true)
  }
  invite(run, 'https://merge.example/', NOW)
  expect(list(run).map(({id}) => id)).toEqual(['it’s', 'one'])
  remove(run, 'one')
  expect(list(run).map(({id}) => id)).toEqual(['it’s'])
  expect(run('SELECT * FROM merge_invitations')).toEqual([])
})

it('makes a link only for the page for merging, not for whatever else is at its address', async () => {
  const [page, other] = [readFileSync('merge/page/index.html', 'utf8'), '<!doctype html><title>Something else</title>']
  const at = answer => isThere('https://merge.example/', async url => (url === 'https://merge.example/devices' ? answer() : assert.fail(url)))
  expect(await Promise.all([() => new Response(page), () => new Response(other), () => new Response(page, {status: 503}), () => { throw new TypeError('no such host') }].map(at))).toEqual([true, false, false, false])
})

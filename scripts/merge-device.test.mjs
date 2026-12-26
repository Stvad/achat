// @vitest-environment node
import {beforeEach, expect, it} from 'vitest'
import {hashOf, INVITED} from '../merge/door'
import {connectStore} from '../merge/store'
import {createTestDatabase} from '../worker/database.testing'
import {invite, list, remove} from './merge-device.mjs'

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

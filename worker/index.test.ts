// @vitest-environment node
import {expect, it} from 'vitest'
import {createTestDatabase} from './database.testing'
import worker from './index'
import {createVapidKey, vapidPublicKey} from './webpush'

const APP = 'https://achat.example'
const vapid = await createVapidKey()
const {db} = createTestDatabase()
const call = (path: string, init?: RequestInit) => worker.fetch(new Request(APP + path, init), {
  ASSETS: {fetch: async () => new Response('the app')}, DB: db, VAPID_PRIVATE_KEY: JSON.stringify(vapid),
})

it('leaves everything outside /push/ to the static files', async () => {
  expect(await (await call('/anything')).text()).toBe('the app')
})

it('hands out the public key only', async () => {
  const text = await (await call('/push/key')).text()
  expect(JSON.parse(text)).toEqual({publicKey: vapidPublicKey(vapid)})
  expect(text).not.toContain(vapid.d)
})

it('refuses callers that don’t say they’re the app, and bodies that are not a small JSON object', async () => {
  const forget = async (body: string, headers: Record<string, string> = {origin: APP}) =>
    (await call('/push/reminders/forget', {method: 'POST', headers, body})).status
  const valid = {list: '11111111-1111-4111-8111-111111111111', endpoint: 'https://web.push.apple.com/one'}
  expect(await forget(JSON.stringify(valid))).toBe(204)
  expect(await forget(JSON.stringify(valid), {})).toBe(403)
  expect(await forget(JSON.stringify(valid), {origin: 'https://example.com'})).toBe(403)
  for (const body of ['', 'text', 'null', '7', JSON.stringify({...valid, padding: 'x'.repeat(4096)})]) expect(await forget(body), body.slice(0, 20)).toBe(400)
})

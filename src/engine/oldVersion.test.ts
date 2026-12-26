import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import {eraseOldVersion, hasOldVersion, ownersOfOldVersion, retireOldVersion} from './oldVersion'

const ME = '@me:example.org'
const session = {homeserverUrl: 'https://hs.example', userId: ME, deviceId: 'OLD', accessToken: 'access', refreshToken: 'refresh', oauthClientId: 'client'}
const MINE = [`matrix-js-sdk:achat-sync:${ME}:OLD`, `achat-crypto:${ME}:OLD::matrix-sdk-crypto`]

let databases: string[]
let requests: {url: string; body: string; auth: string | null}[]
let answer: (url: string) => Response

const metadata = () => Response.json({revocation_endpoint: 'https://auth.example/revoke'})
const save = (value: object) => localStorage.setItem('achat.session', JSON.stringify(value))

beforeEach(() => {
  localStorage.clear()
  databases = [...MINE, 'achat-session']
  requests = []
  answer = url => (url.endsWith('/auth_metadata') ? metadata() : new Response())
  vi.stubGlobal('indexedDB', {
    databases: async () => databases.map(name => ({name})),
    deleteDatabase: (name: string) => {
      databases = databases.filter(other => other !== name)
      const request: {onsuccess?: () => void} = {}
      queueMicrotask(() => request.onsuccess?.())
      return request
    },
  })
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    requests.push({url, body: String(init?.body ?? ''), auth: new Headers(init?.headers).get('Authorization')})
    return answer(url)
  })
})
afterEach(() => vi.unstubAllGlobals())

it('tells whose messages and keys it left, also with a server that has a port', async () => {
  databases = [...MINE, 'achat-crypto:@ann:hs.example:8448:D1::matrix-sdk-crypto-meta', 'achat-session', 'achat-account-a1']
  save({...session, userId: '@bob:x'})
  expect(new Set(await ownersOfOldVersion())).toEqual(new Set([ME, '@ann:hs.example:8448', '@bob:x']))
})

describe('retiring what the matrix-js-sdk version left', () => {
  it('ends the old session on the server, then erases it and its databases only', async () => {
    save(session)
    localStorage.setItem(`mx_pending_events_!room:x`, 'unsent')
    localStorage.setItem('achat.other', 'kept')
    await retireOldVersion(ME)
    const revoked = requests.find(({url}) => url === 'https://auth.example/revoke')
    expect(Object.fromEntries(new URLSearchParams(revoked?.body))).toEqual({token: 'refresh', token_type_hint: 'refresh_token', client_id: 'client'})
    expect(databases).toEqual(['achat-session'])
    expect(Object.keys(localStorage)).toEqual(['achat.other'])
  })

  it('logs a password session out', async () => {
    save({...session, oauthClientId: undefined, refreshToken: undefined})
    await retireOldVersion(ME)
    expect(requests).toEqual([{url: 'https://hs.example/_matrix/client/v3/logout', body: '', auth: 'Bearer access'}])
    expect(databases).toEqual(['achat-session'])
  })

  it.each<[string, (url: string) => Response]>([
    ['the server can’t be reached', () => { throw new TypeError('offline') }],
    ['the server fails', () => new Response(null, {status: 502})],
    ['the server asks to slow down', () => new Response('{}', {status: 429})],
    ['the sign-in server refuses', url => (url.endsWith('/auth_metadata') ? metadata() : new Response('{}', {status: 401}))],
  ])('keeps everything to try again when %s', async (_, failure) => {
    save(session)
    answer = failure
    await expect(retireOldVersion(ME)).rejects.toThrow()
    expect(databases).toHaveLength(3)
    expect(localStorage.getItem('achat.session')).not.toBeNull()
  })

  it('goes on when the server no longer knows the session', async () => {
    save({...session, oauthClientId: undefined})
    answer = () => Response.json({errcode: 'M_UNKNOWN_TOKEN'}, {status: 401})
    await retireOldVersion(ME)
    expect(databases).toEqual(['achat-session'])
  })

  it('keeps a session that only needs refreshing: it still exists on the server', async () => {
    save({...session, oauthClientId: undefined})
    answer = () => Response.json({errcode: 'M_UNKNOWN_TOKEN', soft_logout: true}, {status: 401})
    await expect(retireOldVersion(ME)).rejects.toThrow()
    expect(databases).toHaveLength(3)
  })

  it('leaves another account’s keys alone: this one’s backup doesn’t have them', async () => {
    save(session)
    await retireOldVersion('@someone-else:example.org')
    expect(databases).toHaveLength(3)
    expect(requests).toEqual([])
    expect(localStorage.getItem('achat.session')).not.toBeNull()
  })

  it('knows whether this account left anything', async () => {
    expect(await hasOldVersion(ME)).toBe(true)
    expect(await hasOldVersion('@someone-else:example.org')).toBe(false)
    databases = ['achat-session']
    expect(await hasOldVersion(ME)).toBe(false)
    save(session)
    expect(await hasOldVersion(ME)).toBe(true)
  })

  it('makes no request when there is nothing to retire', async () => {
    databases = ['achat-session']
    await retireOldVersion(ME)
    expect(requests).toEqual([])
  })
})

it('erases it even when the server can’t be reached, when asked to erase the device', async () => {
  save(session)
  answer = () => { throw new TypeError('offline') }
  await eraseOldVersion()
  expect(databases).toEqual(['achat-session'])
  expect(localStorage.getItem('achat.session')).toBeNull()
})

it('erases the login even when the databases can’t be deleted', async () => {
  save(session)
  vi.stubGlobal('indexedDB', {databases: async () => { throw new Error('broken') }})
  await expect(eraseOldVersion()).rejects.toThrow('broken')
  expect(localStorage.getItem('achat.session')).toBeNull()
})

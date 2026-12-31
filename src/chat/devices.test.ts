import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {signingKeys} from '@/engine/status.testing'
import type {ChatCore} from './core'
import {createDevices} from './devices'
import {fakeEngine} from './engine.testing'

const UNLOCKED = {verification: 'verified', recovery: 'enabled', signing_keys: signingKeys(true), backup_unlocked: true}
const NEW_HERE = {verification: 'unverified', recovery: 'incomplete', signing_keys: signingKeys(false), backup_unlocked: false}
const PHONE = {device_id: 'PHONE/1', display_name: 'My phone', is_own: false, is_verified: true, has_keys: true, last_seen_ts: 5}
const HERE = {device_id: 'HERE', display_name: null, is_own: true, is_verified: true, has_keys: true, last_seen_ts: 9}
const PAGE = {account_management_uri: 'https://account.test/me/?lang=en'}
const ACTIONS = ['org.matrix.device_delete', 'org.matrix.devices_list']
const LOGINS = [{user_id: '@me:x', device_id: 'OLD', homeserver: 'https://old.test'}, {user_id: '@you:x', device_id: 'HERE', homeserver: 'https://yours.test'}, {user_id: '@me:x', device_id: 'HERE', homeserver: 'https://hs.test/'}]
const says = vi.fn<(url: string) => Promise<Response>>()
beforeEach(() => {
  says.mockReset().mockImplementation(async () => Response.json({account_management_actions_supported: ACTIONS}))
  vi.stubGlobal('fetch', says)
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

const setUp = (over: {status?: object; devices?: object[]; page?: object | null; logins?: () => Promise<object[]>} = {}) => {
  const {status = UNLOCKED, devices = [HERE, PHONE], page = PAGE, logins = async () => LOGINS} = over
  const {engine} = fakeEngine({
    encryption: {devices: async () => ({devices}), status: async () => status},
    session: {oauthMetadata: async () => page, listAccounts: logins},
  })
  return createDevices({engine, userId: '@me:x', deviceId: 'HERE'} as ChatCore)
}
const list = (over?: Parameters<typeof setUp>[0]) => setUp(over).list()

it('leads to the server’s page for signing out exactly that device', async () => {
  const {devices: [here, phone], page} = await list()
  expect(here).toMatchObject({current: true, signOutPage: null})
  expect(phone).toEqual({id: 'PHONE/1', name: 'My phone', lastSeen: 5, current: false, verified: true, canVerify: true, signOutPage: 'https://account.test/me/?lang=en&action=org.matrix.device_delete&device_id=PHONE%2F1'})
  expect(page).toBe('https://account.test/me/?lang=en&action=org.matrix.devices_list')
  expect(says.mock.calls.map(([url]) => url), 'of the server of this login').toEqual(['https://hs.test/_matrix/client/v1/auth_metadata'])
})

it.each<[string, () => Promise<Response>]>([
  ['says that it can do nothing more', async () => Response.json({account_management_actions_supported: []})],
  ['doesn’t say what it can do', async () => Response.json({account_management_actions_supported: 'org.matrix.device_delete'})],
  ['answers with nothing', async () => Response.json(null)],
  ['answers with a page of somebody else’s', async () => new Response('<!doctype html>')],
  ['refuses', async () => Response.json({account_management_actions_supported: ACTIONS}, {status: 500})],
  ['can’t be reached', async () => { throw new TypeError('Failed to fetch') }],
])('leads to the page itself where the server %s', async (_, answer) => {
  says.mockImplementation(answer)
  const {devices: [, phone], page} = await list()
  expect([phone.signOutPage, page]).toEqual([PAGE.account_management_uri, PAGE.account_management_uri])
})

it.each<[string, () => Promise<object[]>]>([['fails', async () => { throw new Error('storage') }], ['never answers', () => new Promise(() => {})]])(
  'still leads to the page when looking up this login %s', async (_, logins) => {
    vi.useFakeTimers()
    const listed = list({logins})
    await vi.advanceTimersByTimeAsync(5000)
    expect((await listed).page).toBe(PAGE.account_management_uri)
  })

it('waits only a while for a server that doesn’t answer, and asks no more once it has', async () => {
  vi.useFakeTimers()
  let answer: (response: Response) => void = () => {}
  says.mockImplementation(() => new Promise(resolve => { answer = resolve }))
  const devices = setUp()
  const first = devices.list()
  await vi.advanceTimersByTimeAsync(5000)
  expect((await first).page).toBe(PAGE.account_management_uri)
  answer(Response.json({account_management_actions_supported: ACTIONS}))
  await vi.advanceTimersByTimeAsync(0)
  says.mockClear().mockRejectedValue(new TypeError('Failed to fetch'))
  expect((await devices.list()).page).toContain('action=org.matrix.devices_list')
  expect(says).not.toHaveBeenCalled()
})

it.each<[string, () => Promise<Response>]>([
  ['couldn’t be reached', async () => { throw new TypeError('Failed to fetch') }], ['had an error', async () => new Response('{}', {status: 502})], ['was behind a hotel’s page', async () => new Response('<!doctype html>')],
])('asks again after the server %s', async (_, answer) => {
  const devices = setUp()
  says.mockImplementationOnce(answer)
  expect((await devices.list()).page).toBe(PAGE.account_management_uri)
  expect((await devices.list()).page).toContain('action=org.matrix.devices_list')
})

it.each([null, {...PAGE, account_management_uri: null}, {...PAGE, account_management_uri: 'javascript:alert(1)'}, {...PAGE, account_management_uri: 'http://account.test/'}, {...PAGE, account_management_uri: 'account'}])(
  'has no page when the server names none that is safe to open: %j', async page => {
    const found = await list({page})
    expect([found.page, found.devices[1].signOutPage]).toEqual([null, null])
  })

it('signs nobody out from a device without the account’s keys, because another may hold the only copy', async () => {
  const {hasKeys, devices: [, phone], page} = await list({status: NEW_HERE, devices: [{...HERE, is_verified: false}, {...PHONE, is_verified: false}]})
  expect([hasKeys, phone.signOutPage]).toEqual([false, null])
  expect(page).not.toBeNull() // for a phone that was stolen
})

it('doesn’t call others unverified before it can tell', async () => {
  const {devices} = await list({status: NEW_HERE, devices: [{...HERE, is_verified: false}, {...PHONE, is_verified: false}, PHONE]})
  expect(devices.map(({verified}) => verified)).toEqual([false, null, null])
  expect((await list({devices: [HERE, {...PHONE, is_verified: false}]})).devices[1].verified).toBe(false)
})

it('doesn’t claim to know what the engine is still finding out', async () => {
  const {hasKeys, devices: [, phone]} = await list({status: {...UNLOCKED, recovery: 'unknown'}})
  expect([hasKeys, phone.signOutPage]).toEqual([null, null])
})

it('can verify another device only while this one holds the keys', async () => {
  const devices = [HERE, PHONE, {...PHONE, is_verified: false}, {...PHONE, is_verified: false, has_keys: false}]
  const canVerify = async (status: object) => (await list({status, devices})).devices.map(device => device.canVerify)
  expect(await canVerify(UNLOCKED)).toEqual([false, true, true, false])
  expect(await canVerify({...UNLOCKED, signing_keys: signingKeys(false)})).toEqual([false, false, false, false])
  for (const missing of ['master', 'self_signing', 'user_signing'])
    expect(await canVerify({...UNLOCKED, signing_keys: {...signingKeys(true), [missing]: false}}), missing).toEqual([false, false, false, false])
  expect(await canVerify(NEW_HERE)).toEqual([false, false, false, false])
})

it('shows names without what could make them read as something else', async () => {
  const names = async (...given: (string | null)[]) => (await list({devices: given.map(display_name => ({...PHONE, display_name}))})).devices.map(({name}) => name)
  expect(await names('\u202Eenohp\n', ' \u200B ', '', null, 'Ana’s phone')).toEqual(['enohp', null, null, null, 'Ana’s phone'])
})

it('says when to look again', () => {
  const {engine, emit} = fakeEngine({})
  const changed = vi.fn()
  const stop = createDevices({engine} as ChatCore).watch(changed)
  emit({type: 'sync_status', state: 'offline'})
  expect(changed).not.toHaveBeenCalled()
  emit({type: 'sync_status', state: 'live'})
  emit({type: 'encryption_status'})
  expect(changed).toHaveBeenCalledTimes(2)
  stop()
  emit({type: 'encryption_status'})
  expect(changed).toHaveBeenCalledTimes(2)
})

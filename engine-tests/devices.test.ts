// Where the account is signed in, and how to sign a device out. The test server has no page of its own for that, as matrix.org has, so its address is made up. The
// signing out is real. How the list looks is in src/features/devices/YourDevices.test.tsx.
import {expect, it} from 'vitest'
import {people, soon} from './achat.ts'
import {PASSWORD, post} from './shared.ts'

const PAGE = 'https://account.test/me/'
const METADATA = {
  issuer: 'https://account.test/', authorization_endpoint: 'https://account.test/authorize', token_endpoint: 'https://account.test/token',
  revocation_endpoint: 'https://account.test/revoke', registration_endpoint: 'https://account.test/register', response_types_supported: ['code'],
  response_modes_supported: ['query', 'fragment'], grant_types_supported: ['authorization_code', 'refresh_token'], code_challenge_methods_supported: ['S256'],
  account_management_uri: PAGE, account_management_actions_supported: ['org.matrix.devices_list', 'org.matrix.device_delete'],
}

it('shows where the account is signed in, leads to the server’s page for signing one out only with the account’s keys, and signs out nobody itself', async () => {
  const {alice, me, homeserver, open, phone} = await people()
  const login = {type: 'm.login.password', identifier: {type: 'm.id.user', user: me}, password: PASSWORD}
  const {device_id: oldPhone} = await (await post(`${homeserver}/_matrix/client/v3/login`, null, {...login, initial_device_display_name: 'Old phone'})).json() as {device_id: string}
  const asked: string[] = []
  let hasPage = false
  phone.network.between = async (request, send) => {
    asked.push(`${request.method} ${new URL(request.url).pathname}`)
    return hasPage && request.url.includes('/auth_metadata') ? Response.json(METADATA) : send(request)
  }
  const {chat, unlock, me: {session: {device_id: here}}} = await open()
  const look = async () => {
    const {devices, ...rest} = await chat.devices.list()
    const the = (wanted: string) => devices.find(({id}) => id === wanted)
    return {...rest, count: devices.length, here: the(here), old: the(oldPhone)}
  }

  await soon(async () => expect(await look()).toMatchObject({hasKeys: false, page: null, count: 3, here: {name: 'achat', current: true, verified: false, signOutPage: null}}))
  expect((await look()).old, 'a device that isn’t verified can’t tell about others').toMatchObject({name: 'Old phone', current: false, verified: null, signOutPage: null})

  hasPage = true
  expect(await look()).toMatchObject({hasKeys: false, page: `${PAGE}?action=org.matrix.devices_list`, old: {signOutPage: null}})

  await unlock()
  await soon(async () => expect(await look()).toMatchObject({hasKeys: true, here: {verified: true, signOutPage: null}, old: {verified: false, signOutPage: `${PAGE}?action=org.matrix.device_delete&device_id=${oldPhone}`}}))

  // What the server's page does.
  const remove = (auth?: object) => post(`${homeserver}/_matrix/client/v3/delete_devices`, alice.getAccessToken(), {devices: [oldPhone], auth})
  const {session} = await (await remove()).json() as {session: string}
  expect((await remove({...login, session})).status).toBe(200)
  await soon(async () => expect(await look()).toMatchObject({count: 2, old: undefined}))
  expect(asked.filter(request => /^DELETE|delete_devices|\/logout/.test(request))).toEqual([])
  expect((await alice.whoami()).device_id).toBe(alice.getDeviceId())
})

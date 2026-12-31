import {readAccountActions} from '@/engine/homeserver'
import {holdsKeys, toEncryptionStatus} from '@/engine/recovery'
import type {ChatApi} from './api'
import type {ChatCore} from './core'
import {within} from './until'

/** The server's page for an account, opened where it does one thing, if it says that it can. */
const accountPage = ({address, actions}: {address?: string | null; actions: readonly unknown[]}, action: string, more: Record<string, string> = {}): string | null => {
  if (!address || !URL.canParse(address) || new URL(address).protocol !== 'https:') return null
  if (!actions.includes(action)) return address
  const page = new URL(address)
  Object.entries({action, ...more}).forEach(([name, value]) => page.searchParams.set(name, value))
  return page.href
}

/** Without characters that can't be seen or that change the order of the words around the name. Whoever signed in chose it. */
const clean = (name: string | null) => name?.replace(/[\p{Cc}\p{Cf}]/gu, '').trim() || null

const ANSWERED_WITHIN_MS = 5000

/** achat only leads to the server's page. The engine's `deleteDevice` signs a device out by itself on some servers. */
export const createDevices = ({engine: {rpc: {encryption, session}, onEvent}, userId, deviceId}: ChatCore): ChatApi['devices'] => {
  /** What the page can be opened for, once the server has said. The engine knows only its address. */
  let known: readonly unknown[] | null = null
  const learn = async () => {
    // `homeserverInfo` has the server's address too, but asks the server first.
    const login = (await session.listAccounts()).find(({user_id, device_id}) => user_id === userId && device_id === deviceId)
    return known = login ? await readAccountActions(login.homeserver) : []
  }
  // It only makes a link more exact, so nothing else may wait for it for long, or fail with it.
  const actionsOf = async () => known ?? await within(ANSWERED_WITHIN_MS, learn(), 'The server doesn’t say what its page for the account can do.').catch(() => [])
  const findPage = async () => {
    const address = (await session.oauthMetadata())?.account_management_uri
    return {address, actions: address ? await actionsOf() : []}
  }
  return {
    list: async () => {
      const [{devices}, page, status] = await Promise.all([encryption.devices(), findPage(), encryption.status()])
      const state = toEncryptionStatus(status)
      const hasKeys = state === null ? null : state === 'ready'
      const verifiedHere = devices.some(device => device.is_own && device.is_verified)
      return {
        hasKeys,
        page: accountPage(page, 'org.matrix.devices_list'),
        devices: devices.map(({device_id: id, display_name, last_seen_ts: lastSeen, is_own: current, is_verified, has_keys}) => ({
          id, name: clean(display_name), lastSeen, current,
          verified: current || verifiedHere ? is_verified : null,
          canVerify: !current && has_keys && holdsKeys(status),
          signOutPage: current || !hasKeys ? null : accountPage(page, 'org.matrix.device_delete', {device_id: id}),
        })),
      }
    },
    watch: changed => onEvent(event => (event.type === 'encryption_status' || (event.type === 'sync_status' && event.state === 'live')) && changed()),
  }
}

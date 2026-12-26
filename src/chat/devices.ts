import type {OAuthMetadataView} from '@/engine/generated/protocol'
import {holdsKeys, toEncryptionStatus} from '@/engine/recovery'
import type {ChatApi} from './api'
import type {ChatCore} from './core'

/** The server's page for an account, opened where it does one thing, if it says that it can
 *  (https://spec.matrix.org/latest/client-server-api/#account-management-url-discovery). */
const accountPage = (metadata: OAuthMetadataView | null, action: string, more: Record<string, string> = {}): string | null => {
  const address = metadata?.account_management_uri
  if (!address || !URL.canParse(address) || new URL(address).protocol !== 'https:') return null
  if (!metadata.account_management_actions_supported.includes(action)) return address
  const page = new URL(address)
  Object.entries({action, ...more}).forEach(([name, value]) => page.searchParams.set(name, value))
  return page.href
}

/** Without characters that can't be seen or that change the order of the words around the name. Whoever signed in chose it. */
const clean = (name: string | null) => name?.replace(/[\p{Cc}\p{Cf}]/gu, '').trim() || null

/** achat only leads to the server's page. The engine's `deleteDevice` signs a device out by itself on some servers. */
export const createDevices = ({engine}: ChatCore): ChatApi['devices'] => ({
  list: async () => {
    const {encryption, session} = engine.rpc
    const [{devices}, metadata, status] = await Promise.all([encryption.devices(), session.oauthMetadata(), encryption.status()])
    const state = toEncryptionStatus(status)
    const hasKeys = state === null ? null : state === 'ready'
    const verifiedHere = devices.some(device => device.is_own && device.is_verified)
    return {
      hasKeys,
      page: accountPage(metadata, 'org.matrix.devices_list'),
      devices: devices.map(({device_id: id, display_name, last_seen_ts: lastSeen, is_own: current, is_verified, has_keys}) => ({
        id, name: clean(display_name), lastSeen, current,
        verified: current || verifiedHere ? is_verified : null,
        canVerify: !current && has_keys && !is_verified && holdsKeys(status),
        signOutPage: current || !hasKeys ? null : accountPage(metadata, 'org.matrix.device_delete', {device_id: id}),
      })),
    }
  },
  watch: changed => engine.onEvent(event => (event.type === 'encryption_status' || (event.type === 'sync_status' && event.state === 'live')) && changed()),
})

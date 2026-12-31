import type {ChatApi} from './api'
import type {ChatCore} from './core'

const PUSH_APP = 'dev.achat.web'

export const createNotifications = ({engine: {rpc}, deviceId}: ChatCore, areRead: ChatApi['notifications']['areRead']): ChatApi['notifications'] => {
  /** Without those of other apps, such as Element. */
  const registeredKeys = async () => (await rpc.push.webPushers()).flatMap(({app_id, pushkey}) => (app_id === PUSH_APP ? [pushkey] : []))
  return {
    session: deviceId,
    register: async ({endpoint, key, auth, contents}) => {
      await rpc.push.setPusher({pusher: {
        pushkey: key, app_id: PUSH_APP, url: `https://${location.host}/_matrix/push/v1/notify`, device_display_name: 'achat',
        web_push: {endpoint, p256dh: key, auth}, event_id_only: !contents, append: false,
      }})
    },
    unregister: async key => {
      await rpc.push.removePusher({pushkey: key, app_id: PUSH_APP})
    },
    isRegistered: async key => (await registeredKeys()).includes(key),
    registeredKeys,
    areRead,
  }
}

import type {ChatApi} from './api'
import type {ChatCore} from './core'

const PUSH_APP = 'dev.achat.web'

export const createNotifications = ({engine: {rpc}, deviceId}: ChatCore): ChatApi['notifications'] => ({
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
  isRegistered: async key => (await rpc.push.webPushers()).some(({app_id, pushkey}) => app_id === PUSH_APP && pushkey === key),
})

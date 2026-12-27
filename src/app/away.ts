import {useSyncExternalStore} from 'react'
import {useChatData} from './context'

const watch = (tell: () => void) => {
  document.addEventListener('visibilitychange', tell)
  return () => document.removeEventListener('visibilitychange', tell)
}

/** Nobody can see what arrives in an open conversation: the page is `hidden`, or nothing arrives, as while the device sleeps or
 *  without a connection. What came then was missed, and isn't something that scrolls in while somebody looks. */
export const useAway = () => {
  const isHidden = useSyncExternalStore(watch, () => document.visibilityState !== 'visible')
  const isCutOff = useChatData(chat => !chat.live(), [])
  return {isHidden, isAway: isHidden || isCutOff}
}

import {useSomebodyThere} from './attendance'
import {useChatData} from './context'

/** Nobody sees what arrives in an open conversation: nobody is there (`isUnattended`), or nothing arrives, as while the device sleeps or
 *  without a connection. What came then was missed, and isn't something that scrolls in while somebody looks. */
export const useAway = () => {
  const isUnattended = !useSomebodyThere()
  const isCutOff = useChatData(chat => !chat.live(), [])
  return {isUnattended, isAway: isUnattended || isCutOff}
}

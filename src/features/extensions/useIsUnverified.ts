import {useEffect, useState} from 'react'
import {useChatData, useStill, useWholeChat} from '@/app/context'
import {inTime, SOON_MS} from './inTime'

/** Unlike below a message, it counts here for everybody who isn't verified, also while that isn't known: what's at stake is more
 *  than one message. */
export const useIsUnverified = (from: {id: string; mine?: boolean} | null | undefined): {isUnverified: boolean; isLooking: boolean} => {
  const chat = useWholeChat()
  const id = from && !from.mine ? from.id : null
  const trust = useStill(useChatData(c => (id === null ? 'verified' : c.identities.of(id)?.trust), [id]))
  const [looked, setLooked] = useState<string | null>(null)
  useEffect(() => {
    if (id !== null) void inTime(chat.identities.look(id), SOON_MS).catch(error => console.warn('Who sent this extension couldn’t be checked', error)).then(() => setLooked(id))
  }, [chat, id])
  return {isUnverified: trust !== 'verified', isLooking: trust === undefined && looked !== id}
}

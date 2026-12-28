import {useEffect, useState} from 'react'
import {useChat, useChatData, useStill} from '@/app/context'
import {roomStatusFacet} from '@/app/extensionPoints'
import type {ChatApi} from '@/chat/api'
import './partnerAway.css'

type Away = 'invited' | 'gone'
/** Whether the other one of two gets what's written in their chat. Null if they do, or nothing is known of them. */
const lookFor = async ({people}: ChatApi, roomId: string, personId: string): Promise<Away | null> => {
  const partner = (await people.inRoom(roomId)).find(({id}) => id === personId)
  if (partner) return partner.invited ? 'invited' : null
  if (await people.former(roomId, personId)) return 'gone'
  return (await people.banned(roomId)).some(({id}) => id === personId) ? 'gone' : null
}

/** Doesn't promise that they can read it later: a device they sign in on after it was sent may never get the keys. */
const WORDS: Record<Away, string> = {
  invited: 'hasn’t accepted the invitation yet. Until they do, they can’t read what you write here.',
  gone: 'isn’t in this chat, so they don’t get what you write here.',
}

const PartnerAway = ({roomId, personId}: {roomId: string; personId: string}) => {
  const chat = useChat()
  const isLive = useChatData(({live}) => live(), []) // what couldn't be found out offline is asked again
  const [latest, setLatest] = useState<Away | null>(null)
  const away = useStill(latest)
  useEffect(() => {
    let newest = 0
    const look = () => {
      const mine = ++newest
      lookFor(chat, roomId, personId).then(found => mine === newest && setLatest(found), error => console.warn('Whether the other one is in the chat isn’t known', error))
    }
    look()
    const stop = chat.people.watch(roomId, look)
    return () => {
      newest++ // or an answer from before could still count
      stop()
    }
  }, [chat, roomId, personId, isLive])
  return away && <p className="partner-away" role="status">{`${personId} ${WORDS[away]}`}</p>
}

const OfDirect = ({roomId}: {roomId: string}) => {
  const personId = useChatData(chat => {
    const room = chat.room(roomId)
    return room && !room.replaced ? room.personId : null
  }, [roomId])
  return personId !== null && <PartnerAway key={personId} roomId={roomId} personId={personId} />
}

export const partnerAwayFeature = roomStatusFacet.of({id: 'partner-away', Component: OfDirect})

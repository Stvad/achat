import {useEffect, useState} from 'react'
import {useChat, useChatData, useStill} from '@/app/context'
import {roomStatusFacet} from '@/app/extensionPoints'
import type {ChatApi} from '@/chat/api'
import './partnerAway.css'

type Away = 'invited' | 'gone'
/** Whether the other one of two gets what's written in their chat. Null if they do, or it isn't known. */
const lookFor = async ({people}: ChatApi, roomId: string, personId: string): Promise<Away | null> => {
  const partner = (await people.inRoom(roomId)).find(({id}) => id === personId)
  if (partner) return partner.invited ? 'invited' : null
  return await people.former(roomId, personId) ? 'gone' : null
}

/** Doesn't promise that they can read it later: a device they sign in on after it was sent may never get the keys. */
const WORDS: Record<Away, (personId: string) => string> = {
  invited: personId => `${personId} hasn’t accepted the invitation yet. Until they do, they can’t read what you write here.`,
  gone: personId => `${personId} isn’t in this chat. They declined the invitation or left, so they don’t get what you write here.`,
}

const PartnerAway = ({roomId, personId}: {roomId: string; personId: string}) => {
  const chat = useChat()
  const [latest, setLatest] = useState<Away | null>(null)
  const away = useStill(latest)
  useEffect(() => {
    let newest = 0
    const look = () => {
      const mine = ++newest
      lookFor(chat, roomId, personId).catch(error => {
        console.warn('Whether the other one is in the chat isn’t known', error)
        return null
      }).then(found => mine === newest && setLatest(found))
    }
    look()
    const stop = chat.people.watch(roomId, look)
    return () => {
      newest++
      stop()
    }
  }, [chat, roomId, personId])
  return away && <p className="partner-away" role="status">{WORDS[away](personId)}</p>
}

const OfDirect = ({roomId}: {roomId: string}) => {
  const {threads: {here}} = useChat()
  const personId = useChatData(chat => {
    const room = chat.room(roomId)
    return room && !room.replaced ? room.personId : null
  }, [roomId])
  // The chat beside a thread says it already.
  return here === null && personId !== null && <PartnerAway key={`${roomId} ${personId}`} roomId={roomId} personId={personId} />
}

export const partnerAwayFeature = roomStatusFacet.of({id: 'partner-away', Component: OfDirect})

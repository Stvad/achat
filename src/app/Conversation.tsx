import {useEffect, useRef} from 'react'
import {Contributions} from './Boundary'
import {Composer} from './Composer'
import {AroundProvider, CoveredProvider, useChatData, useFacet, useMove} from './context'
import {Doubts, useMayWrite} from './Doubts'
import {roomStatusFacet} from './extensionPoints'
import {Settled} from './settled'
import {Timeline} from './Timeline'

/** What someone sends isn't among old messages, so it takes them to the newest. */
const useNewestOnSending = (roomId: string, around: string | null) => {
  const move = useMove()
  const sending = useChatData(c => {
    const last = around === null ? undefined : c.messages(roomId).at(-1)
    return last?.mine && last.status === 'sending' ? last.id : null
  }, [roomId, around])
  /** One can still be on its way from before. */
  const before = useRef({around, sending})
  useEffect(() => {
    if (before.current.around !== around) before.current = {around, sending}
    if (around === null || sending === null || sending === before.current.sending) return
    move(roomId, null, {eventId: null})
  }, [roomId, around, sending, move])
}

/** The messages of a room, or of a thread inside `ThreadProvider`, and what's below them for answering. `around` is
 *  the old message that the room shows. Without `textBox` under a thread, where nobody could see it. */
export const Conversation = ({roomId, around = null, covered, textBox = true}: {roomId: string; around?: string | null; covered: boolean; textBox?: boolean}) => {
  const statuses = useFacet(roomStatusFacet)
  const mayWrite = useMayWrite(roomId)
  useNewestOnSending(roomId, around)
  const timeline = <CoveredProvider value={covered}><Timeline key={around} roomId={roomId} covered={covered} /></CoveredProvider>
  return (
    <>
      {around === null ? timeline : <AroundProvider roomId={roomId} around={around}>{timeline}</AroundProvider>}
      {textBox && (
        <Settled>
          <Doubts roomId={roomId} />
          {mayWrite && <Contributions items={statuses} props={{roomId}} />}
        </Settled>
      )}
      {textBox && mayWrite && <Composer roomId={roomId} covered={covered} />}
    </>
  )
}

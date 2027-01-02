import {Contributions} from './Boundary'
import {Composer} from './Composer'
import {AroundProvider, CoveredProvider, useChat, useChatData, useFacet} from './context'
import {Doubts, useMayWrite} from './Doubts'
import {roomStatusFacet} from './extensionPoints'
import {useOpenPlace} from './openPlaces'
import {Replaced} from './Replaced'
import {Settled} from './settled'
import {Timeline} from './Timeline'

/** The messages of a room, or of a thread inside `ThreadProvider`, and what's below them for answering. `around` is
 *  the old message that the room shows. Without `textBox` under a thread, where nobody could see it. */
export const Conversation = ({roomId, around = null, covered, textBox = true}: {roomId: string; around?: string | null; covered: boolean; textBox?: boolean}) => {
  const statuses = useFacet(roomStatusFacet)
  const mayWrite = useMayWrite(roomId)
  useOpenPlace(roomId, useChat().threads.here, !covered)
  const timeline = <CoveredProvider value={covered}><Timeline key={around} roomId={roomId} covered={covered} /></CoveredProvider>
  const isClosed = useChatData(chat => chat.room(roomId)?.replaced === true, [roomId])
  return (
    <>
      {around === null ? timeline : <AroundProvider roomId={roomId} around={around}>{timeline}</AroundProvider>}
      {around !== null && <p className="older-place" role="status">You’re looking at older messages</p>}
      {textBox && (
        <Settled>
          {isClosed ? <Replaced key={roomId} roomId={roomId} /> : <Doubts roomId={roomId} />}
          {(isClosed || mayWrite) && <Contributions items={statuses} props={{roomId}} />}
        </Settled>
      )}
      {textBox && mayWrite && !isClosed && <Composer roomId={roomId} covered={covered} />}
    </>
  )
}

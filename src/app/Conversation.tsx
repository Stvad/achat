import {Contributions} from './Boundary'
import {Composer} from './Composer'
import {ThreadProvider, useFacet} from './context'
import {roomStatusFacet} from './extensionPoints'
import {Timeline} from './Timeline'

/** The messages, and what's below them for answering. `under` says what covers it. Under another
 *  conversation it has no text box, because both would take what's pasted or dropped. */
export const Conversation = ({roomId, under = null}: {roomId: string; under?: 'panel' | 'conversation' | null}) => {
  const statuses = useFacet(roomStatusFacet)
  return (
    <>
      <Timeline roomId={roomId} covered={under !== null} />
      {under !== 'conversation' && <><Contributions items={statuses} props={{roomId}} /><Composer roomId={roomId} /></>}
    </>
  )
}

/** The same for one thread. `threadId` is the server's id of the message it's about. */
export const ThreadConversation = ({roomId, threadId}: {roomId: string; threadId: string}) => (
  <ThreadProvider roomId={roomId} threadId={threadId}><Conversation roomId={roomId} /></ThreadProvider>
)

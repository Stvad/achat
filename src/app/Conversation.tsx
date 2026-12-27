import {Contributions} from './Boundary'
import {Composer} from './Composer'
import {CoveredProvider, useFacet} from './context'
import {Doubts, useMayWrite} from './Doubts'
import {roomStatusFacet} from './extensionPoints'
import {Settled} from './settled'
import {Timeline} from './Timeline'

/** The messages of a room, or of a thread inside `ThreadProvider`, and what's below them for answering.
 *  Without `textBox` under a thread, where nobody could see it. */
export const Conversation = ({roomId, covered, textBox = true}: {roomId: string; covered: boolean; textBox?: boolean}) => {
  const statuses = useFacet(roomStatusFacet)
  const mayWrite = useMayWrite(roomId)
  return (
    <>
      <CoveredProvider value={covered}><Timeline roomId={roomId} covered={covered} /></CoveredProvider>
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

import {Contributions} from './Boundary'
import {Composer} from './Composer'
import {CoveredProvider, useFacet} from './context'
import {roomStatusFacet} from './extensionPoints'
import {Timeline} from './Timeline'

/** The messages of a room, or of a thread inside `ThreadProvider`, and what's below them for answering.
 *  Without `textBox` under a thread, where nobody could see it. */
export const Conversation = ({roomId, covered, textBox = true}: {roomId: string; covered: boolean; textBox?: boolean}) => {
  const statuses = useFacet(roomStatusFacet)
  return (
    <>
      <CoveredProvider value={covered}><Timeline roomId={roomId} covered={covered} /></CoveredProvider>
      {textBox && <><Contributions items={statuses} props={{roomId}} /><Composer roomId={roomId} covered={covered} /></>}
    </>
  )
}

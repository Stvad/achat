import {useChatData, useFacet} from './context'
import {backSignsFacet} from './extensionPoints'
import {roomListHref} from './route'

/** From a chat to the list. It's there only where the list isn't in sight (`.back`). The sign lies over the header, so
 *  that nothing moves under a finger when it comes, grows or goes. */
export const BackToRooms = ({roomId}: {roomId: string}) => {
  const signs = useFacet(backSignsFacet)
  const sign = useChatData(chat => signs.map(({sign}) => sign(roomId, chat)).findLast(found => found !== null), [signs, roomId])
  return (
    <a href={roomListHref} className="icon-button back" aria-label={['Back to rooms', sign?.label].filter(Boolean).join(', ')}>‹{sign && <span className="badge">{sign.text}</span>}</a>
  )
}

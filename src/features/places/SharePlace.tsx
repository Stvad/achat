import {ThreadProvider, useAnswering, useChat, useChatData} from '@/app/context'
import {Sheet} from '@/app/Sheet'
import {useAttempt} from '../useAttempt'
import {formatDistance, mapsHref} from './maps'
import {useWhereabouts} from './whereabouts'

const Whereabouts = ({roomId, close}: {roomId: string; close: () => void}) => {
  const chat = useChat()
  const {place, problem} = useWhereabouts()
  const {replyTo, answered} = useAnswering(roomId)
  const {busy, error, attempt} = useAttempt()
  const readable = useChatData(({room}) => room(roomId)?.encrypted === false, [roomId])
  return (
    <div className="share-place">
      <h3>Send where you are</h3>
      <p className="quiet" role="status">
        {!place ? problem ?? 'Finding where you are…' : <>Found you{place.accuracy !== null && ` within ${formatDistance(place.accuracy)}`}. <a href={mapsHref(place)} target="_blank" rel="noreferrer noopener">Check on Google Maps</a></>}
      </p>
      {readable && <p className="quiet">This chat isn’t encrypted, so its servers can read where you are too.</p>}
      {error && <p className="error" role="alert">{error}</p>}
      <div className="share-place-actions">
        <button className="chip" disabled={busy} onClick={close}>Cancel</button>
        <button className="primary" disabled={!place || busy} onClick={() => void attempt(async () => {
          await chat.places.send(roomId, {place: place!, replyTo})
          answered()
          close()
        })}>{busy ? 'Sending…' : 'Send location'}</button>
      </div>
    </div>
  )
}

/** For a sheet that isn't inside the conversation: where it's sent has to be said. */
export const WhereaboutsIn = ({roomId, threadId, close}: {roomId: string; threadId: string | null; close: () => void}) => {
  const whereabouts = <Whereabouts roomId={roomId} close={close} />
  return threadId === null ? whereabouts : <ThreadProvider roomId={roomId} threadId={threadId}>{whereabouts}</ThreadProvider>
}
export const SharePlace = ({roomId, onClose}: {roomId: string; onClose: () => void}) =>
  <Sheet label="Send your location" onClose={onClose}>{close => <Whereabouts roomId={roomId} close={close} />}</Sheet>

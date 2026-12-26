import {useState} from 'react'
import {useAnswering, useChat, useChatData, useDraft} from '@/app/context'
import {Sheet} from '@/app/Sheet'
import {useAttempt} from '../useAttempt'
import {formatDistance, mapsHref} from './maps'
import {PinIcon} from './PinIcon'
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

/** Makes room for the text once there is some. */
export const SharePlace = ({roomId}: {roomId: string}) => {
  const [open, setOpen] = useState(false)
  const {text} = useDraft(roomId)
  return (
    <>
      {!text && <button className="icon-button share-place-button" aria-label="Send your location" title="Send your location" onClick={() => setOpen(true)}><PinIcon /></button>}
      {open && <Sheet label="Send your location" onClose={() => setOpen(false)}>{close => <Whereabouts roomId={roomId} close={close} />}</Sheet>}
    </>
  )
}

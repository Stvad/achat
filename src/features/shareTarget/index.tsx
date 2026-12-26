import {useState, useSyncExternalStore} from 'react'
import {useChat, useComposers} from '@/app/context'
import {noticesFacet, screensFacet} from '@/app/extensionPoints'
import {RoomPicker} from '@/app/RoomPicker'
import {goInstead, roomHref, roomListHref, screenHref} from '@/app/route'
import {stagingOf} from '../media/staging'
import {forgetShared, shared, subscribeToShared} from './shared'
import './shareTarget.css'

/** public/sw.js opens it. */
const SCREEN = 'share'

const useShared = () => useSyncExternalStore(subscribeToShared, shared)
const forget = () => void forgetShared().catch(error => console.warn('What was shared is still on this device', error))

/** Picking a conversation only puts it there, ready to send, as with a file that was chosen or pasted. */
const SendTo = () => {
  const chat = useChat()
  const composers = useComposers()
  const waiting = useShared()
  const [done, setDone] = useState(false)
  if (waiting === undefined || done) return null
  if (!waiting) return <p className="quiet pad">There’s nothing here to send. If you just shared something, try once more.</p>
  const {text, files} = waiting
  const pick = (roomId: string) => {
    setDone(true)
    if (files.length) void stagingOf(chat).add(roomId, files, {body: text}).then(forget) // or it could be on neither side if achat closes
    else {
      composers.restore(roomId, {body: text}, null)
      forget()
    }
    // The list comes first in the history. What's before this screen is an earlier page, and going back
    // to that would start achat once more.
    history.replaceState({}, '', roomListHref)
    location.hash = roomHref(roomId)
  }
  const discard = () => {
    setDone(true)
    forget()
    goInstead(roomListHref)
  }
  return (
    <div>
      <div className="shared">
        <div>
          {files.length > 0 && <p className="quiet">{files.length > 1 && `${files.length} files: `}{files.map(({name}) => name).join(', ')}</p>}
          {text && <p>{text}</p>}
        </div>
        <button className="chip" onClick={discard}>Discard</button>
      </div>
      <RoomPicker onPick={pick} />
    </div>
  )
}

/** For when the screen was left, by going back or for signing in elsewhere. */
const Waiting = () => useShared() ? (
  <aside className="banner">
    <span>Something you shared hasn’t been sent yet.</span>
    <span className="choices">
      <button className="chip" onClick={forget}>Discard</button>
      <button className="primary" onClick={() => { location.hash = screenHref(SCREEN) }}>Choose a conversation</button>
    </span>
  </aside>
) : null

export const shareTargetFeature = [
  screensFacet.of({id: SCREEN, title: 'Send to', Component: SendTo}),
  noticesFacet.of({id: 'shared', Component: Waiting}),
]

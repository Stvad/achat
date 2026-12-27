import {useState, useSyncExternalStore} from 'react'
import {useChat, useComposers} from '@/app/context'
import {noticesFacet, screensFacet} from '@/app/extensionPoints'
import {RoomPicker} from '@/app/RoomPicker'
import {goInstead, roomHref, roomListHref, screenHref} from '@/app/route'
import {stagingOf} from '../media/staging'
import {forgetOne, setAside, shared, subscribeToShared, type Shared} from './shared'
import './shareTarget.css'

/** public/sw.js opens it, with this argument if there's nothing to send because it couldn't be kept. */
const SCREEN = 'share'
const NOT_KEPT = 'not-kept'

const useShared = () => useSyncExternalStore(subscribeToShared, shared)
const forget = (one: Shared) => void forgetOne(one).catch(error => console.warn('What was shared is still on this device', error))

/** Picking a conversation only puts it there, ready to send, as with a file that was chosen or pasted. */
const SendTo = ({argument}: {argument: string | null}) => {
  const chat = useChat()
  const composers = useComposers()
  const waiting = useShared()
  const [done, setDone] = useState(false)
  if (argument === NOT_KEPT) return <p className="error pad" role="alert">What you just shared didn’t reach achat. This device may be full. Make some room on it, then share it again.</p>
  if (waiting === undefined || done) return null
  const [one] = waiting
  if (!one) return <p className="quiet pad">There’s nothing here to send. If you just shared something, try once more.</p>
  const {text, files} = one
  /** Once it's in the chat. On a full device its words may be only in this page, and then it's offered again after achat closed. */
  const finish = () => (chat.drafts.texts.areKept() ? forget(one) : setAside(one))
  const pick = (roomId: string) => {
    setDone(true)
    if (files.length) {
      setAside(one)
      // Only now, or it could be on neither side if achat closes. That's also why there's no hurry on a full device.
      void stagingOf(chat).add(roomId, files, {body: text}).then(finish)
    } else {
      composers.restore(roomId, {body: text}, null)
      finish()
    }
    // The list comes first in the history. What's before this screen is an earlier page, and going back
    // to that would start achat once more.
    history.replaceState({}, '', roomListHref)
    location.hash = roomHref(roomId)
  }
  const discard = () => {
    setDone(true)
    forget(one)
    goInstead(roomListHref)
  }
  if (one.isUnreadable) return <div className="shared"><p className="error" role="alert">{UNREADABLE}</p><button className="chip" onClick={discard}>OK</button></div>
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

const UNREADABLE = 'What you shared can’t be read any more. Share it again.'
const nameOf = ({files, text}: Shared) => files.length ? files.map(({name}) => name).join(', ') : text

/** For when the screen was left, by going back or for signing in elsewhere, or when something else was shared since. */
const Waiting = () => {
  const [one, ...others] = useShared() ?? []
  if (!one) return null
  if (one.isUnreadable) return <aside className="banner" key={one.key}><span>{UNREADABLE}</span><button className="chip" onClick={() => forget(one)}>OK</button></aside>
  return (
    <aside className="banner" key={one.key}>
      <span>Something you shared hasn’t been sent yet: <span className="shared-name">{nameOf(one)}</span>{others.length > 0 && ` (and ${others.length} more)`}</span>
      <span className="choices">
        <button className="chip" onClick={() => forget(one)}>Discard</button>
        <button className="primary" onClick={() => { location.hash = screenHref(SCREEN) }}>Choose a conversation</button>
      </span>
    </aside>
  )
}

export const shareTargetFeature = [
  screensFacet.of({id: SCREEN, title: 'Send to', Component: SendTo}),
  noticesFacet.of({id: 'shared', Component: Waiting}),
]

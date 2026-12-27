import {useEffect, useState} from 'react'
import type {Replacement, RoomPreview} from '@/chat/api'
import {useChat, useChatData, useComposers, useDraft, useFacet, useWaitingFiles, useWholeChat} from './context'
import {carriersFacet} from './extensionPoints'
import {Picture} from './Picture'
import {roomHref} from './route'
import {plainName} from './TrustSign'
import './Replaced.css'

/** Takes what waits unsent here along to the text box of the new room, and goes there. */
const useGoOn = (roomId: string) => {
  const [chat, whole, composers, carriers] = [useChat(), useWholeChat(), useComposers(), useFacet(carriersFacet)]
  return (next: string) => {
    composers.carry(roomId, next)
    carriers.forEach(({id, carry}) => void carry({chat, roomId}, {chat: whole, roomId: next}).catch(error => console.warn(`What waits stays in the old room: ${id}`, error)))
    location.hash = roomHref(next)
  }
}

const whatIsKnown = ({people, encrypted}: RoomPreview) =>
  [people !== null && `${people} ${people === 1 ? 'person' : 'people'}`, encrypted === null && 'may not be encrypted'].filter(Boolean).join(' · ')

/** Where it leads, before anyone joins. Whoever closed the old room can have named any other. */
const NewRoom = ({next, goOn}: {next: NonNullable<Replacement['next']>; goOn: (roomId: string) => void}) => {
  const chat = useChat()
  /** Null if the server doesn't say. */
  const [room, setRoom] = useState<RoomPreview | null>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const {address} = next
  const via = next.via.join(' ')
  useEffect(() => {
    let gone = false
    chat.joining.look({kind: 'room', address, via: via.split(' '), messageId: null}).then(found => !gone && setRoom(found), () => !gone && setRoom(null))
    return () => { gone = true }
  }, [chat, address, via])
  const join = async () => {
    setBusy(true)
    setError('')
    const from = location.hash
    try {
      const joined = await chat.joining.join(next)
      if (location.hash === from) goOn(joined)
    } catch (e) {
      setError((e as Error).message)
    }
    setBusy(false)
  }
  if (room === undefined) return <p className="quiet">Looking…</p>
  const name = plainName(room?.name ?? address)
  return (
    <>
      <div className="new-room">
        <Picture id={address} name={name} picture={room?.picture ?? null} shape="group" />
        <p>
          <b>{name}</b>
          {name !== address && <small className="quiet">{address}</small>}
          <small className="quiet">{room ? whatIsKnown(room) : 'The server says nothing about this room.'}</small>
          {room?.encrypted === false && <small><span className="trust warning">Not encrypted</span></small>}
        </p>
      </div>
      {room?.space ? <p>That’s a space, not a chat, so nobody can write there.</p> : (
        <>
          {room?.access !== 'open' && !error && <p className="quiet">You may need an invitation.</p>}
          {error && <p className="error" role="alert">{error}</p>}
          <button className="primary" disabled={busy} onClick={() => void join()}>{busy ? 'Joining…' : 'Join'}</button>
        </>
      )}
    </>
  )
}

const Unsent = ({roomId, goesAlong}: {roomId: string; goesAlong: boolean}) => {
  const composers = useComposers()
  useDraft(roomId) // draws again when it changes
  const words = composers.unsent(roomId)
  const filesWait = useWaitingFiles(roomId, useChat().threads.here)
  if (!words && !filesWait) return null
  return (
    <>
      <p>{words ? 'You haven’t sent this yet.' : 'Files or a recording of yours wait here.'}{goesAlong && (words ? ' It goes along to the new room.' : ' They go along to the new room.')}</p>
      {words && <blockquote>{words}</blockquote>}
    </>
  )
}

/** Takes the place of the text box in a room that was closed for a newer one. Nobody reads what's written here any more,
 *  although the server would still take it from an admin. Part of the shell, so that no extension can take it away. */
export const Replaced = ({roomId}: {roomId: string}) => {
  const {threads: {here}} = useChat()
  const replaced = useChatData(chat => chat.replaced.by(roomId), [roomId])
  /** An invitation can come while this is open, and then there's more to say of the room. */
  const isInvited = useChatData(chat => !!replaced?.next && chat.room(replaced.next.address)?.invited === true, [replaced?.next?.address])
  const goOn = useGoOn(roomId)
  if (!replaced) return <aside className="replaced"><b>This chat is closed.</b></aside>
  const {next, by, joined, confirmed} = replaced
  const who = by.me ? <>You closed</> : <>{plainName(by.name)} <small className="quiet">{by.id}</small> closed</>
  return (
    <aside className="replaced" role="status">
      <b>{next ? 'This chat goes on in a new room.' : 'This chat is closed.'}</b>
      <p>{who} this one{next ? '.' : ', and didn’t say where it goes on.'}</p>
      {next && joined && !confirmed && <p>The new room doesn’t say that it belongs to this one. If that surprises you, ask first.</p>}
      <Unsent roomId={roomId} goesAlong={!!next && (joined || here === null)} />
      {next && (joined ? <button className="primary" onClick={() => goOn(next.address)}>Open</button>
        // Beside a thread, or behind it, the room says all of this.
        : here !== null ? <a href={roomHref(roomId)}>See where</a>
          : <NewRoom key={`${next.address} ${isInvited}`} next={next} goOn={goOn} />)}
    </aside>
  )
}

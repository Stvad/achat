import {useCallback, useEffect, useEffectEvent, useState, useSyncExternalStore, type ReactNode} from 'react'
import type {Replacement, RoomPreview} from '@/chat/api'
import {useChat, useChatData, useComposers, useFacet, useWaitingFiles, useWholeChat} from './context'
import {carriersFacet} from './extensionPoints'
import {NotEncrypted} from './NotEncrypted'
import {Picture} from './Picture'
import {roomHref} from './route'
import {useSettled} from './settled'
import {plainName} from './TrustSign'
import './Replaced.css'

/** Nobody has to wait longer for what a server says about a room. */
const LOOK_MS = 8000

/** Takes what waits unsent here along to the text box of the new room, and goes there. */
const useGoOn = (roomId: string) => {
  const [chat, whole, composers, carriers] = [useChat(), useWholeChat(), useComposers(), useFacet(carriersFacet)]
  return (next: string) => {
    composers.carry(roomId, next)
    carriers.forEach(({id, carry}) => void carry({chat, roomId}, {chat: whole, roomId: next}).catch(error => console.warn(`What waits stays in the old room: ${id}`, error)))
    location.hash = roomHref(next)
  }
}

const whatIsKnown = ({people}: Pick<RoomPreview, 'people'>) => people !== null && `${people} ${people === 1 ? 'person' : 'people'}`

/** Which room it is, by more than a name, which anyone can give to a room. */
const Which = ({id, name = id, picture = null, encrypted, children}: {id: string; name?: string; picture?: string | null; encrypted?: boolean | null; children?: ReactNode}) => (
  <div className="new-room">
    <Picture id={id} name={plainName(name)} picture={picture} shape="group" />
    <p>
      <b><bdi>{plainName(name)}</bdi></b>
      {name !== id && <small className="quiet">{id}</small>}
      {children && <small className="quiet">{children}</small>}
      {encrypted !== undefined && <small><NotEncrypted room={{encrypted, invited: false}} /></small>}
    </p>
  </div>
)

/** Where it leads, before anyone joins. Whoever closed the old room can have named any other. */
const NewRoom = ({next, onJoined}: {next: NonNullable<Replacement['next']>; onJoined: () => void}) => {
  const chat = useChat()
  const isLive = useChatData(({live}) => live(), [])
  /** Null if the server doesn't say. */
  const [room, setRoom] = useState<RoomPreview | null>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const look = useCallback(() => chat.joining.look({kind: 'room', ...next, messageId: null}).catch(() => null), [chat, next])
  useEffect(() => {
    let gone = false
    const show = (found: RoomPreview | null) => !gone && setRoom(before => found ?? before ?? null)
    const timer = setTimeout(show, LOOK_MS, null)
    void look().then(found => {
      clearTimeout(timer)
      show(found)
    })
    return () => {
      gone = true
      clearTimeout(timer)
    }
  }, [look, isLive]) // what couldn't be asked without a connection is asked once there is one
  const join = async () => {
    setBusy(true)
    setError('')
    try {
      await chat.joining.join(next)
      onJoined()
      setRoom(await look()) // a space only says now what it is
    } catch (e) {
      setError((e as Error).message)
    }
    setBusy(false)
  }
  if (room === undefined) return <p className="quiet">Looking…</p>
  return (
    <>
      <Which id={next.address} name={room?.name} picture={room?.picture} encrypted={room?.encrypted}>{room ? whatIsKnown(room) : isLive ? 'The server says nothing about this room.' : 'Without a connection, there’s no more to say about this room.'}</Which>
      {room?.space ? <p>That’s a space, not a chat, so nobody can write there.</p> : (
        <>
          {(!room || room.access === 'maybe') && !error && <p className="quiet">You may need an invitation.</p>}
          {error && <p className="error" role="alert">{error}</p>}
          <button className="primary" disabled={busy} onClick={() => void join()}>{busy ? 'Joining…' : 'Join'}</button>
        </>
      )}
    </>
  )
}

const Unsent = ({roomId, goesAlong}: {roomId: string; goesAlong: boolean}) => {
  const composers = useComposers()
  const words = useSyncExternalStore(composers.subscribe, () => composers.unsent(roomId))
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
  const nextRoom = useChatData(chat => (replaced?.next && replaced.joined ? chat.room(replaced.next.address) : null), [replaced])
  const goOn = useGoOn(roomId)
  /** What someone joined from here. It opens by itself only once it's in the list: until then, and with a space for good, there's
   *  no text box that what waits here could go to. And only if it says that it belongs to this one, or nobody would see the warning. */
  const [joinedNow, setJoinedNow] = useState<string | null>(null)
  const isThere = !!replaced?.joined && replaced.confirmed === true && replaced.next?.address === joinedNow
  const open = useEffectEvent(() => goOn(joinedNow!))
  useEffect(() => { if (isThere) open() }, [isThere])
  const settled = useSettled<HTMLElement>()
  if (!replaced) return <aside className="replaced"><b>This chat is closed.</b></aside>
  const {next, by, joined, confirmed} = replaced
  const who = by.me ? <>You closed</> : <><bdi>{plainName(by.name)}</bdi> <small className="quiet"><bdi>{by.id}</bdi></small> closed</>
  return (
    <aside className="replaced" role="status" {...settled}>
      <b>{next ? 'This chat goes on in a new room.' : 'This chat is closed.'}</b>
      <p>{who} this one{next ? '.' : ', and didn’t say where it goes on.'}</p>
      <Unsent roomId={roomId} goesAlong={!!next && (joined || here === null)} />
      {next && joined && confirmed === false && <p>You’re in the new room already, but it doesn’t say that it belongs to this one. If that surprises you, ask first.</p>}
      {next && nextRoom && <Which id={next.address} name={nextRoom.name} picture={nextRoom.picture} encrypted={nextRoom.encrypted} />}
      {next && (joined ? confirmed === null ? <p key="asking" className="quiet">Looking…</p> : <button key={next.address} className="primary" onClick={() => goOn(next.address)}>Open</button>
        // Beside a thread, or behind it, the room says all of this.
        : here !== null ? <a href={roomHref(roomId)}>See where</a>
          : <NewRoom key={`${next.address} ${isInvited}`} next={next} onJoined={() => setJoinedNow(next.address)} />)}
    </aside>
  )
}

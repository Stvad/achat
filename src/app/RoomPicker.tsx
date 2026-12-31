import {useMemo, useState} from 'react'
import {NOT_ENCRYPTED} from '@/chat/trust'
import {arrangeRooms} from './arrangeRooms'
import {useChatData} from './context'
import {RoomPicture} from './Picture'
import {WarningWords} from './WarningWords'
import {Words} from './Words'
import './roomList.css'
import {lastWords} from './sentMark'
import {useStill} from './still'

/** For choosing where something goes, in the order of the room list. Invitations are left out, because
 *  nothing can be sent there yet, and rooms that were replaced, because nothing can any more. */
export const RoomPicker = ({onPick}: {onPick: (roomId: string) => void}) => {
  const rooms = useStill(useChatData(chat => (chat.ready() ? chat.rooms().filter(({invited, replaced}) => !invited && !replaced) : null), []))
  const [query, setQuery] = useState('')
  const {main, low} = useMemo(() => arrangeRooms(rooms ?? [], query), [rooms, query])
  const offered = [...main, ...low]
  if (!rooms) return <p className="quiet pad">Loading your rooms…</p>
  return (
    <>
      <input className="search" type="search" placeholder="Find a conversation" aria-label="Find a conversation" value={query} onChange={e => setQuery(e.target.value)} />
      <ul className="rooms">
        {offered.map(room => (
          <li key={room.id}>
            <button className="pick" onClick={() => onPick(room.id)}>
              <RoomPicture room={room} />
              <span className="room-name">{room.name}</span>
              {room.encrypted === false ? <span className="preview"><span className="encryption"><WarningWords text={NOT_ENCRYPTED} /></span></span> : <span className="preview"><Words says={lastWords(room)} /></span>}
            </button>
          </li>
        ))}
        {!offered.length && <li className="quiet pad">{query.trim() ? 'No conversation with that name.' : 'No conversations yet.'}</li>}
      </ul>
    </>
  )
}

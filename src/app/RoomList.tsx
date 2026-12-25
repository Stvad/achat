import {memo, useCallback, useState} from 'react'
import type {RoomSummary} from '@/chat/api'
import {useChat, useChatData} from './context'
import {formatWhen} from './dates'
import {roomHref} from './route'

const RoomRow = memo(({room, selected, onJoin}: {room: RoomSummary; selected: boolean; onJoin: (roomId: string) => void}) => (
  <li>
    <a href={roomHref(room.id)} aria-current={selected ? 'page' : undefined}>
      <span className="room-name">{room.name}</span>
      <time>{formatWhen(room.lastActivity)}</time>
      <span className="preview">{room.invited ? 'You’re invited' : room.preview}</span>
      {room.unread > 0 && <span className="badge">{room.unread}</span>}
    </a>
    {room.invited && <button className="chip" onClick={() => onJoin(room.id)}>Join</button>}
  </li>
))

export const RoomList = ({selected}: {selected: string | null}) => {
  const chat = useChat()
  const rooms = useChatData(c => c.rooms(), [])
  const [query, setQuery] = useState('')
  const [error, setError] = useState('')
  const join = useCallback((roomId: string) => void chat.join(roomId).catch(e => setError((e as Error).message)), [chat])
  const shown = rooms.filter(room => room.name.toLowerCase().includes(query.trim().toLowerCase()))
  return (
    <>
      <input className="search" type="search" placeholder="Find a room" aria-label="Find a room" value={query} onChange={e => setQuery(e.target.value)} />
      {error && <p className="error" role="alert">{error}</p>}
      <ul className="rooms">
        {shown.map(room => <RoomRow key={room.id} room={room} selected={room.id === selected} onJoin={join} />)}
      </ul>
      {!shown.length && <p className="quiet pad">{rooms.length ? 'No room matches that.' : 'No rooms yet.'}</p>}
    </>
  )
}

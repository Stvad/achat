import {useState} from 'react'
import {useChat, useChatData} from './context'
import {roomHref} from './route'

const formatWhen = (time: number) => {
  if (time <= 0) return ''
  const date = new Date(time)
  const today = date.toDateString() === new Date().toDateString()
  return date.toLocaleString([], today ? {hour: 'numeric', minute: '2-digit'} : {month: 'short', day: 'numeric'})
}

export const RoomList = ({selected}: {selected: string | null}) => {
  const chat = useChat()
  const rooms = useChatData(c => c.rooms(), [])
  const [query, setQuery] = useState('')
  const [error, setError] = useState('')
  const shown = rooms.filter(room => room.name.toLowerCase().includes(query.trim().toLowerCase()))
  return (
    <>
      <input className="search" type="search" placeholder="Find a room" aria-label="Find a room" value={query} onChange={e => setQuery(e.target.value)} />
      {error && <p className="error" role="alert">{error}</p>}
      <ul className="rooms">
        {shown.map(room => (
          <li key={room.id}>
            <a href={roomHref(room.id)} aria-current={room.id === selected ? 'page' : undefined}>
              <span className="room-name">{room.name}</span>
              <time>{formatWhen(room.lastActivity)}</time>
              <span className="preview">{room.invited ? 'You’re invited' : room.preview}</span>
              {room.unread > 0 && <span className="badge">{room.unread}</span>}
            </a>
            {room.invited && <button className="chip" onClick={() => chat.join(room.id).catch(e => setError((e as Error).message))}>Join</button>}
          </li>
        ))}
      </ul>
      {!shown.length && <p className="quiet pad">{rooms.length ? 'No room matches that.' : 'No rooms yet.'}</p>}
    </>
  )
}

import {memo, useMemo, useState} from 'react'
import type {RoomSummary} from '@/chat/api'
import {ActionSheet} from './ActionSheet'
import {arrangeRooms} from './arrangeRooms'
import {Contributions} from './Boundary'
import {useChat, useChatData, useFacet} from './context'
import {formatWhen} from './dates'
import {roomFiltersFacet, roomListButtonsFacet, roomMenuFacet, searchSectionsFacet} from './extensionPoints'
import {useHoldLink} from './holdLink'
import {Picture} from './Picture'
import './roomList.css'
import {roomHref} from './route'

const Badge = ({room}: {room: RoomSummary}) => {
  if (room.mentions > 0) return <span className="badge" aria-label={`${room.mentions} mentions`}>@{room.mentions > 1 && ` ${room.mentions}`}</span>
  if (room.unread > 0) return <span className="badge" aria-label={`${room.unread} unread`}>{room.unread > 99 ? '99+' : room.unread}</span>
  if (room.markedUnread) return <span className="badge dot" role="img" aria-label="Marked unread" />
  if (room.quietNews) return <span className="badge dot quiet-news" role="img" aria-label="New messages, without notifications" />
  return null
}

const RoomRow = memo(({room, selected}: {room: RoomSummary; selected: boolean}) => {
  const chat = useChat()
  const items = useFacet(roomMenuFacet).filter(item => item.applies?.(room, chat) ?? true)
    .toSorted((a, b) => Number(!!a.destructive) - Number(!!b.destructive))
  const [menu, setMenu] = useState(false)
  const hold = useHoldLink(() => items.length > 0 && setMenu(true))
  return (
    <li className={room.unread > 0 || room.markedUnread ? 'unread' : undefined}>
      <a href={roomHref(room.id)} aria-current={selected ? 'page' : undefined} draggable={false} {...hold}>
        <Picture id={room.personId ?? room.id} name={room.name} picture={room.picture} shape={room.direct ? 'person' : 'group'} />
        <span className="room-name">{room.name}</span>
        <span className="room-when">
          {room.favourite && <span role="img" aria-label="Favourite">★</span>}
          {room.notify === 'none' && <span role="img" aria-label="Notifications off"><MutedIcon /></span>}
          <time>{formatWhen(room.lastActivity)}</time>
        </span>
        <span className="preview">{room.invited ? 'You’re invited' : room.preview}</span>
        {room.invited ? <span className="badge">New</span> : <Badge room={room} />}
      </a>
      {items.length > 0 && <button className="more" aria-label={`Options for ${room.name}`} onClick={() => setMenu(true)}>⋯</button>}
      {menu && (
        <ActionSheet label="Room options" heading={room.name} onClose={() => setMenu(false)}
          actions={items.map(item => ({id: item.id, label: item.label(room), destructive: item.destructive, run: () => item.run(room, chat)}))} />
      )}
    </li>
  )
})

const MutedIcon = () => (
  <svg viewBox="0 0 16 16" width="13" height="13"><path d="M4 11V7a4 4 0 0 1 6.6-3M12 7v4l1.2 1.5H5.500M7 14.500h2M2.500 2.500l11 11" /></svg>
)

/** Rows of rooms kept out of the way. Says on the outside whether there's a mention inside. */
const LowPriority = ({rooms, selected}: {rooms: readonly RoomSummary[]; selected: string | null}) => {
  const [open, setOpen] = useState(false)
  const mentions = rooms.reduce((sum, room) => sum + room.mentions, 0)
  return (
    <>
      <li className="low-priority">
        <button aria-expanded={open} onClick={() => setOpen(!open)}>
          <span>Low priority</span>
          {mentions > 0 ? <span className="badge" aria-label={`${mentions} mentions`}>@</span> : rooms.some(room => room.quietNews) && <span className="badge dot quiet-news" />}
          <span className="quiet">{rooms.length} {open ? '▴' : '▾'}</span>
        </button>
      </li>
      {open && rooms.map(room => <RoomRow key={room.id} room={room} selected={room.id === selected} />)}
    </>
  )
}

export const RoomList = ({selected}: {selected: string | null}) => {
  const rooms = useChatData(chat => chat.rooms(), [])
  const sources = useFacet(roomFiltersFacet)
  const sections = useFacet(searchSectionsFacet)
  const buttons = useFacet(roomListButtonsFacet)
  const filters = useChatData(chat => sources.flatMap(source => source.choices(chat).map(choice => ({...choice, id: `${source.id}/${choice.id}`}))), [sources])
  const [query, setQuery] = useState('')
  const [filterId, setFilterId] = useState<string | null>(null)
  const filter = filters.find(({id}) => id === filterId)
  const {main, low} = useMemo(() => arrangeRooms(filter ? rooms.filter(filter.matches) : rooms, query), [rooms, filter, query])
  return (
    <>
      <input className="search" type="search" placeholder="Search" aria-label="Search" value={query} onChange={e => setQuery(e.target.value)} />
      {filters.length > 0 && (
        <div className="filters" role="group" aria-label="Show only">
          {filters.map(({id, label}) => (
            <button key={id} className="chip" aria-pressed={id === filter?.id} onClick={() => setFilterId(id === filter?.id ? null : id)}>{label}</button>
          ))}
        </div>
      )}
      <div className="rooms-area">
        <div className="rooms-scroller">
          <ul className="rooms">
            {main.map(room => <RoomRow key={room.id} room={room} selected={room.id === selected} />)}
            {low.length > 0 && <LowPriority rooms={low} selected={selected} />}
            {!main.length && !low.length && <li className="quiet pad">{!rooms.length ? 'No conversations yet.' : query ? 'No conversation with that name.' : 'Nothing here.'}</li>}
          </ul>
          {query.trim() && <Contributions items={sections} props={{query: query.trim()}} />}
        </div>
        <div className="floating"><Contributions items={buttons} props={{}} /></div>
      </div>
    </>
  )
}

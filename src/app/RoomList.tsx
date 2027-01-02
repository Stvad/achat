import {memo, useLayoutEffect, useMemo, useState, type MouseEvent} from 'react'
import type {RoomSummary} from '@/chat/api'
import {calledBy} from '@/chat/words'
import {doesApply, isInMenu, menuOf, useActionsIn} from './actions'
import {ActionSheet} from './ActionSheet'
import {arrangeRooms, withoutLeftBehind} from './arrangeRooms'
import {hasListBeside} from './beside'
import {Contributions} from './Boundary'
import {useChat, useChatData, useDraft, useFacet, useRoomFacet, useRoomsWithDrafts, useShownRooms, useThreadDrafts, useWaitingFiles} from './context'
import {roomFiltersFacet, roomListButtonsFacet, roomSignsFacet, roomWordsFacet, searchSectionsFacet, type RoomWords} from './extensionPoints'
import {useHoldLink} from './holdLink'
import {RoomPicture} from './Picture'
import './roomList.css'
import {hasJustComeBack, readRoute, roomHref} from './route'
import {useOpened} from './Sheet'
import {focusAt} from './shortcuts/focus'
import {PlaceKeys} from './shortcuts/PlaceKeys'
import {MOST_PLACES} from './shortcuts/shell'
import {lastWords} from './sentMark'
import {useStill} from './still'
import {useLasting} from './useLasting'
import {When} from './When'
import {Words} from './Words'

const Badge = ({room}: {room: RoomSummary}) => {
  if (room.mentions > 0) return <span className="badge" aria-label={`${room.mentions} mentions`}>@{room.mentions > 1 && ` ${room.mentions}`}</span>
  if (room.unread > 0) return <span className="badge" aria-label={`${room.unread} unread`}>{room.unread > 99 ? '99+' : room.unread}</span>
  if (room.markedUnread) return <span className="badge dot" role="img" aria-label="Marked unread" />
  if (room.quietNews) return <span className="badge dot quiet-news" role="img" aria-label="New messages, without notifications" />
  return null
}

/** Everything takes a moment to be sent. */
const PATIENCE_MS = 5000
/** What waits for the person there, if anything. Someone may think it was sent, for example if the phone closed achat right then. */
const useWaiting = (room: RoomSummary, isOpen: boolean): RoomWords | null => {
  const draft = useDraft(room.id).text.trim()
  const filesWait = useWaitingFiles(room.id)
  const [draftInThread] = useThreadDrafts(room.id).values()
  const failed = useChatData(({outbox}) => {
    const [first] = outbox.failed(room.id)
    return first && calledBy(first)
  }, [room.id])
  // Also one that was refused: the next one counts as that for a moment, though it gets through.
  const isLate = useLasting(room.unsent !== null, PATIENCE_MS)
  if (room.invited) return {text: 'You’re invited'}
  if (failed !== undefined) return {label: 'Not sent', text: failed}
  if ((draft || filesWait) && !isOpen) return {label: 'Draft', text: draft}
  if (draftInThread !== undefined && !isOpen) return {label: 'Draft in a thread', text: draftInThread}
  // After a restart, that's all that says so of one that the server has refused.
  return room.unsent ? {...(isLate && {label: room.unsent === 'failed' ? 'Not sent' : 'Not sent yet'}), ...lastWords(room)} : null
}
const RoomRow = memo(({room, selected, place, onMenu}: {room: RoomSummary; selected: boolean; place?: number; onMenu: (roomId: string) => void}) => {
  const chat = useChat()
  const hasMenu = useActionsIn(room.id, 'room').some(action => isInMenu(action) && doesApply(action, {room, chat}))
  const hold = useHoldLink(hasMenu ? () => onMenu(room.id) : null)
  const waiting = useWaiting(room, selected)
  const sources = useRoomFacet(roomWordsFacet, room.id)
  const says = waiting ?? sources.reduceRight<RoomWords | null>((said, {words}) => said ?? words({room, isOpen: selected}), null)
  const signs = useRoomFacet(roomSignsFacet, room.id).flatMap(({id, sign}) => {
    const shown = sign({room, isOpen: selected})
    return shown ? [{...shown, id}] : []
  })
  const badge = room.invited ? <span className="badge">New</span> : <Badge room={room} />
  return (
    <li className={room.unread > 0 || room.markedUnread ? 'unread' : undefined}>
      <a href={roomHref(room.id)} aria-current={selected ? 'page' : undefined} draggable={false} {...hold}>
        <RoomPicture room={room} />
        <span className="room-name">{room.name}</span>
        <span className="room-when">
          {room.favourite && <span role="img" aria-label="Favourite">★</span>}
          {room.notify === 'none' && <span role="img" aria-label="Notifications off"><MutedIcon /></span>}
          <When at={room.lastActivity} />
        </span>
        {/* A line of its own, so that the words go on under the time. */}
        <span className="room-says">
          <span className="preview">{says && <Words says={says} />}</span>
          {signs.map(({id, text, label}) => <span key={id} className="room-sign" role="img" aria-label={label}>{text}</span>)}
          {badge}
        </span>
      </a>
      {place !== undefined && <PlaceKeys place={place} />}
      {hasMenu && <button className="more" aria-label={`Options for ${room.name}`} onClick={() => onMenu(room.id)}>⋯</button>}
    </li>
  )
})

/** Not inside its row: the browser closes a dialog that moves, and rows move whenever a message arrives. */
const RoomMenu = ({room, onClose}: {room: RoomSummary; onClose: () => void}) => {
  const at = {room, chat: useChat()}
  return (
    <ActionSheet label="Room options" heading={room.name} onClose={onClose} actions={menuOf(useActionsIn(room.id, 'room'), at, () => at)} />
  )
}

const MutedIcon = () => (
  <svg viewBox="0 0 16 16" width="13" height="13"><path d="M4 11V7a4 4 0 0 1 6.6-3M12 7v4l1.2 1.5H5.500M7 14.500h2M2.500 2.500l11 11" /></svg>
)

/** Only for those, or every row would be drawn anew when one moves to the top. */
const placeWithKeys = (i: number) => (i < MOST_PLACES ? i + 1 : undefined)

/** Rows of rooms kept out of the way. Says on the outside whether there's a mention inside. */
const LowPriority = ({rooms, open, onToggle, selected, before, onMenu}: {
  rooms: readonly RoomSummary[]
  open: boolean
  onToggle: () => void
  selected: string | null
  /** How many are above these. */
  before: number
  onMenu: (roomId: string) => void
}) => {
  const mentions = rooms.reduce((sum, room) => sum + room.mentions, 0)
  return (
    <>
      <li className="low-priority">
        <button aria-expanded={open} onClick={onToggle}>
          <span>Low priority</span>
          {mentions > 0 ? <span className="badge" aria-label={`${mentions} mentions`}>@</span> : rooms.some(room => room.quietNews) && <span className="badge dot quiet-news" />}
          <span className="quiet">{rooms.length} {open ? '▴' : '▾'}</span>
        </button>
      </li>
      {open && rooms.map((room, i) => <RoomRow key={room.id} place={placeWithKeys(before + i)} room={room} selected={room.id === selected} onMenu={onMenu} />)}
    </>
  )
}

export const RoomList = ({selected}: {selected: string | null}) => {
  const rooms = useStill(useChatData(chat => chat.rooms(), []))
  const sources = useFacet(roomFiltersFacet)
  const sections = useFacet(searchSectionsFacet)
  const buttons = useFacet(roomListButtonsFacet)
  const filters = useChatData(chat => sources.flatMap(source => source.choices(chat).map(choice => ({...choice, id: `${source.id}/${choice.id}`}))), [sources])
  const [query, setQuery] = useState('')
  const [filterId, setFilterId] = useState<string | null>(null)
  const filter = filters.find(({id}) => id === filterId)
  const menu = useOpened<string>()
  const menuRoom = rooms.find(({id}) => id === menu.what)
  const chat = useChat()
  const drafts = useRoomsWithDrafts()
  const {main, low} = useMemo(() => {
    if (query.trim()) return arrangeRooms(rooms, query)
    const listed = withoutLeftBehind(rooms, ({id}) => id === selected || drafts.has(id) || chat.outbox.failed(id).length > 0)
    return arrangeRooms(filter ? listed.filter(filter.matches) : listed, '', filter?.isLast)
  }, [chat, rooms, filter, query, drafts, selected])
  const [lowOpen, setLowOpen] = useState(false)
  const shownRooms = useShownRooms()
  useLayoutEffect(() => { shownRooms.current = [...main, ...(lowOpen ? low : [])].map(({id}) => id) }, [shownRooms, main, low, lowOpen])
  /** Where the list goes away, one often comes back to it for the next result. Where it stays, it's there for all conversations again. */
  const endSearch = ({target, currentTarget, detail, defaultPrevented, metaKey, ctrlKey, shiftKey, altKey}: MouseEvent) => {
    const link = (target as Element).closest('a[href^="#"]')
    if (!link || defaultPrevented || metaKey || ctrlKey || shiftKey || altKey || !query || !hasListBeside()) return
    setQuery('')
    currentTarget.scrollTop = 0
    // By keyboard. The link that has the focus can go away with the results.
    if (detail === 0) focusAt(readRoute(link.getAttribute('href')!), readRoute(location.hash))
  }
  const dropSecondHalf = (event: MouseEvent) => {
    const link = (event.target as Element).closest('a[href^="#"]')
    if (selected !== null && link?.getAttribute('href') === roomHref(selected) && hasJustComeBack(event.timeStamp)) event.preventDefault()
  }
  return (
    <>
      <input className="search" type="search" placeholder="Search" aria-label="Search" value={query} onFocus={e => e.target.select()} onChange={e => setQuery(e.target.value)} />
      {filters.length > 0 && (
        <div className="filters" role="group" aria-label="Show only">
          {filters.map(({id, label}) => (
            <button key={id} className="chip" aria-pressed={id === filter?.id} onClick={() => setFilterId(id === filter?.id ? null : id)}>{label}</button>
          ))}
        </div>
      )}
      {filter?.about && !query.trim() && <a className="about-filter" href={filter.about.href}>{filter.about.label} ›</a>}
      <div className="rooms-area">
        <div className="rooms-scroller" onClick={endSearch} onClickCapture={dropSecondHalf}>
          <ul className="rooms">
            {main.map((room, i) => <RoomRow key={room.id} place={placeWithKeys(i)} room={room} selected={room.id === selected} onMenu={menu.open} />)}
            {low.length > 0 && <LowPriority rooms={low} open={lowOpen} onToggle={() => setLowOpen(!lowOpen)} before={main.length} selected={selected} onMenu={menu.open} />}
            {!main.length && !low.length && <li className="quiet pad">{!rooms.length ? 'No conversations yet.' : query ? 'No conversation with that name.' : 'Nothing here.'}</li>}
          </ul>
          {query.trim() && <Contributions items={sections} props={{query: query.trim()}} />}
        </div>
        {menuRoom && <RoomMenu key={menu.nth} room={menuRoom} onClose={menu.close} />}
        <div className="floating"><Contributions items={buttons} props={{}} /></div>
      </div>
    </>
  )
}

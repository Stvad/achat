import {useEffect, useMemo, useRef, useState, type KeyboardEvent} from 'react'
import {arrangeRooms} from '@/app/arrangeRooms'
import {Contributions} from '@/app/Boundary'
import {useFacet, useWholeChat} from '@/app/context'
import {searchSectionsFacet} from '@/app/extensionPoints'
import {Picture, RoomPicture} from '@/app/Picture'
import {readRoute, roomHref, screenHref} from '@/app/route'
import {goTo, isComposing} from '@/app/shortcuts'
import type {ChatApi, Person, RoomSummary} from '@/chat/api'
import {visitedIn} from './visited'

const TYPING_MS = 300
const MIN_LETTERS = 2
const MOST_ROOMS = 8

/** Without a word yet: where someone was last, so that going back and forth takes the fewest keys. Not where they are. */
const recent = (chat: ChatApi, rooms: readonly RoomSummary[]) => {
  const visited = visitedIn(chat)
  const placeOf = ({id}: RoomSummary) => (visited.includes(id) ? visited.indexOf(id) : visited.length)
  return rooms.toSorted((a, b) => placeOf(a) - placeOf(b)).filter(({id}) => id !== readRoute(location.hash).roomId)
}

/** People there's no conversation with yet. The server is asked for them. */
const useOthers = (query: string, rooms: readonly RoomSummary[]) => {
  const chat = useWholeChat()
  const [found, setFound] = useState<{for: string; people: readonly Person[]}>({for: '', people: []})
  useEffect(() => {
    if (query.length < MIN_LETTERS) return
    let outdated = false
    const timer = setTimeout(() => void chat.people.find(query).catch(() => []).then(people => !outdated && setFound({for: query, people})), TYPING_MS)
    return () => {
      outdated = true
      clearTimeout(timer)
    }
  }, [chat, query])
  // Not those for what was typed before, or Enter would go to them.
  return found.for !== query ? [] : found.people.filter(({id, me}) => !me && !rooms.some(({personId}) => personId === id))
}

/** Goes to a conversation, a person or a message by a few letters of it. */
export const Jump = ({close}: {close: () => void}) => {
  const chat = useWholeChat()
  const sections = useFacet(searchSectionsFacet)
  const [text, setText] = useState('')
  const query = text.trim()
  // As they were when it opened, or what Enter picks could change under someone's fingers.
  const [rooms] = useState(() => chat.rooms())
  const offered = useMemo(() => {
    const {main, low} = arrangeRooms(rooms, query)
    return (query ? main : recent(chat, [...main, ...low])).slice(0, MOST_ROOMS)
  }, [chat, rooms, query])
  const others = useOthers(query, rooms)
  const address = chat.joining.addressIn(query)
  const box = useRef<HTMLInputElement>(null)
  const results = useRef<HTMLDivElement>(null)
  // Not those for what was typed before: a busy section still shows them.
  const choices = () => [...results.current!.querySelectorAll<HTMLElement>('a[href], button')].filter(choice => !choice.closest('[aria-busy=true]'))

  const onKeyDown = (event: KeyboardEvent) => {
    if (isComposing(event.nativeEvent) || event.metaKey || event.ctrlKey || event.altKey) return
    const all = choices()
    const at = all.indexOf(document.activeElement as HTMLElement)
    const move = {ArrowDown: 1, ArrowUp: -1}[event.key]
    if (move) {
      event.preventDefault()
      // The first is what Enter takes already, so the arrow goes on from there.
      const next = Math.min((at < 0 ? 0 : at) + move, all.length - 1)
      if (next <= 0) box.current!.focus()
      else all[next].focus()
    } else if (event.key === 'Enter' && at < 0) {
      event.preventDefault()
      all[0]?.click()
    } else if (event.key.length === 1 && event.key !== ' ' && at >= 0) box.current!.focus() // what's typed goes there
  }
  return (
    <div className="jump" onKeyDown={onKeyDown} onClickCapture={event => {
      const link = (event.target as Element).closest<HTMLAnchorElement>('a[href^="#"]')
      if (!link || event.metaKey || event.ctrlKey || event.shiftKey) return
      event.preventDefault()
      close() // first, because nothing outside can take the focus while it's open
      goTo(link.getAttribute('href')!)
    }}>
      <input className="search" type="search" ref={box} autoFocus placeholder="Go to a conversation, person or message" aria-label="Go to a conversation, person or message"
        autoCapitalize="off" autoCorrect="off" spellCheck={false} value={text} onChange={event => setText(event.target.value)} />
      <div className="jump-results" ref={results}>
        <ul>
          {offered.map(room => (
            <li key={room.id}><a className="jump-to" href={roomHref(room.id)}>
              <RoomPicture room={room} /><span className="room-name">{room.name}</span>
              {room.unread > 0 && <span className="badge" aria-label={`${room.unread} unread`}>{room.unread > 99 ? '99+' : room.unread}</span>}
            </a></li>
          ))}
          {address && <li><a className="jump-to" href={screenHref('join', query)}><span className="room-name">Open {query}</span></a></li>}
          {others.map(person => (
            <li key={person.id}><a className="jump-to" href={screenHref('join', person.id)}>
              <Picture id={person.id} name={person.name} picture={person.picture} shape="person" /><span className="room-name">{person.name}</span><small className="quiet">{person.id}</small>
            </a></li>
          ))}
        </ul>
        {query && <Contributions items={sections} props={{query}} />}
      </div>
    </div>
  )
}

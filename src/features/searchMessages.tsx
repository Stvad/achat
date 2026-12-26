import {useEffect, useMemo, useState} from 'react'
import {useChat, useChatData} from '@/app/context'
import {panelsFacet, searchSectionsFacet} from '@/app/extensionPoints'
import type {FoundMessage, SearchReach} from '@/chat/api'
import {openMessageHref} from './openMessage'
import {markMatches} from './searchHighlight'
import './searchMessages.css'

const TYPING_MS = 250
const day = new Intl.DateTimeFormat([], {year: 'numeric', month: 'short', day: 'numeric'})

const LIMITS: Record<Exclude<SearchReach, 'everything'>, string> = {
  'still-reading': 'Older messages are still being added to the search on this device, so some may be missing.',
  'some-unreadable': 'Part of the history couldn’t be read, so some messages may be missing.',
  full: 'Only the newest messages are searched. This device has reached the limit it keeps.',
}

const Reach = () => {
  const reach = useChatData(chat => chat.search.index()?.reach, [])
  return reach && reach !== 'everything' ? <p className="reach quiet">{LIMITS[reach]}</p> : null
}

/** `paged` once more than the first page is shown. */
type State = {for: string; found: readonly FoundMessage[]; more: boolean; paged?: boolean; error?: string}
const NOTHING: State = {for: '', found: [], more: false}

const useSearch = (query: string, roomId?: string) => {
  const chat = useChat()
  const [state, setState] = useState<State>(NOTHING)
  const indexed = useChatData(c => c.search.index()?.messages, [])
  // Starting over would take away the further pages someone is reading.
  const reading = state.paged && state.for === query
  useEffect(() => {
    if (!query || reading) return
    let outdated = false
    const timer = setTimeout(() => {
      chat.search.messages(query, {roomId}).then(
        page => !outdated && setState({for: query, ...page}),
        (e: Error) => !outdated && setState({for: query, found: [], more: false, error: e.message}),
      )
    }, TYPING_MS)
    return () => {
      outdated = true
      clearTimeout(timer)
    }
  }, [chat, query, roomId, indexed, reading])
  const loadMore = async () => {
    const {found, more} = await chat.search.messages(query, {roomId, skip: state.found.length})
    setState(now => {
      if (now.for !== query) return now
      const known = new Set(now.found.map(({id}) => id))
      return {...now, found: [...now.found, ...found.filter(({id}) => !known.has(id))], more, paged: true}
    })
  }
  return {...state, searching: state.for !== query, loadMore}
}

const Found = ({message, inRoom}: {message: FoundMessage; inRoom: boolean}) => {
  const parts = useMemo(() => markMatches(message.body, message.matched), [message])
  return (
    <li>
      <a href={openMessageHref(message.roomId, message.id)}>
        <span className="from">{inRoom ? message.senderName : `${message.senderName} in ${message.roomName}`}</span>
        <time>{day.format(message.sentAt)}</time>
        <span className="words">{parts.map(({text, matches}, i) => (matches ? <mark key={i}>{text}</mark> : text))}</span>
      </a>
    </li>
  )
}

const Results = ({query, roomId}: {query: string; roomId?: string}) => {
  const {found, more, error, searching, loadMore} = useSearch(query, roomId)
  const [loading, setLoading] = useState(false)
  if (!query) return null
  return (
    <section className="found" aria-label="Messages" aria-busy={searching}>
      <h3>Messages</h3>
      <Reach />
      {error && <p className="error pad" role="alert">{error}</p>}
      <ul>{found.map(message => <Found key={message.id} message={message} inRoom={!!roomId} />)}</ul>
      {!found.length && !error && <p className="quiet pad">{searching ? 'Searching…' : 'No message with that.'}</p>}
      {more && <button className="chip" disabled={loading} onClick={() => {
        setLoading(true)
        loadMore().catch(e => console.warn('No more results', e)).finally(() => setLoading(false))
      }}>{loading ? 'Loading…' : 'More results'}</button>}
    </section>
  )
}

const SearchRoom = ({roomId}: {roomId: string}) => {
  const [query, setQuery] = useState('')
  return (
    <div>
      <input className="search" type="search" autoFocus placeholder="Search in this conversation" aria-label="Search in this conversation" value={query} onChange={e => setQuery(e.target.value)} />
      <Results query={query.trim()} roomId={roomId} />
    </div>
  )
}

export const searchMessagesFeature = [
  searchSectionsFacet.of({id: 'messages', Component: Results}),
  panelsFacet.of({id: 'search', title: 'Search', Component: SearchRoom}),
]

import {useEffect, useMemo, useState} from 'react'
import {useChat, useChatData, useWholeChat} from '@/app/context'
import {panelsFacet, searchSectionsFacet, actionsFacet} from '@/app/extensionPoints'
import {messageHref, panelHref, readRoute} from '@/app/route'
import {When} from '@/app/When'
import type {ChatApi, FoundMessage, SearchPage, SearchReach} from '@/chat/api'
import {markMatches} from './searchHighlight'
import {useAttempt} from './useAttempt'
import './searchMessages.css'

const TYPING_MS = 250

const LIMITS: Record<Exclude<SearchReach, 'everything'>, string> = {
  'still-reading': 'Older messages are still being added to the search on this device, so some may be missing.',
  'some-unreadable': 'Part of the history couldn’t be read, so some messages may be missing.',
  full: 'Only the newest messages are searched. This device has reached the limit it keeps.',
}

/** `answered` once a search is done. If how far the index got still isn't known by then, something may be missing. */
const Reach = ({answered}: {answered: boolean}) => {
  const reach = useChatData(chat => chat.search.index()?.reach, []) ?? (answered && 'still-reading')
  return reach && reach !== 'everything' ? <p className="reach quiet">{LIMITS[reach]}</p> : null
}

/** `paged` once more than the first page is shown. */
type State = SearchPage & {for: string; paged?: boolean; error?: string}
const NOTHING: State = {for: '', found: [], more: null}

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
        (e: Error) => !outdated && setState({for: query, found: [], more: null, error: e.message}),
      )
    }, TYPING_MS)
    return () => {
      outdated = true
      clearTimeout(timer)
    }
  }, [chat, query, roomId, indexed, reading])
  const loadMore = async () => {
    const {more: read} = state
    if (!read) return
    const {found, more} = await read()
    setState(now => {
      if (now.more !== read) return now // another search came between
      const known = new Set(now.found.map(({id}) => id)) // a new message moves the others down
      return {...now, found: [...now.found, ...found.filter(({id}) => !known.has(id))], more, paged: true}
    })
  }
  return {...state, searching: state.for !== query, loadMore}
}

/** The chat's name stands over the first of those from it, unless there's only one chat. */
const Found = ({message, inRoom, before}: {message: FoundMessage; inRoom: boolean; before: FoundMessage | undefined}) => {
  const parts = useMemo(() => markMatches(message.body, message.matched), [message])
  const chatName = message.roomName || 'A chat that isn’t in the list'
  return (
    <li>
      {!inRoom && before?.roomId !== message.roomId && <h4>{chatName}</h4>}
      <a href={messageHref(message.roomId, message.id)}>
        {!inRoom && <span className="unseen">{chatName}</span>}
        <span className="words">{message.from !== null && <><span className="from">{message.from}:</span> </>}{parts.map(({text, matches}, i) => (matches ? <mark key={i}>{text}</mark> : text))}</span>
        <When at={message.sentAt} />
      </a>
    </li>
  )
}

const More = ({load}: {load: () => Promise<void>}) => {
  const {busy, error, attempt} = useAttempt()
  return (
    <>
      {error && <p className="error pad" role="alert">{error}</p>}
      <button className="chip" disabled={busy} onClick={() => void attempt(load)}>{busy ? 'Loading…' : 'More results'}</button>
    </>
  )
}

const Results = ({query, roomId}: {query: string; roomId?: string}) => {
  const {found, more, error, searching, loadMore} = useSearch(query, roomId)
  if (!query) return null
  return (
    <section className="found" aria-label="Messages" aria-busy={searching}>
      <h3>Messages</h3>
      <Reach answered={!searching} />
      {error && <p className="error pad" role="alert">{error}</p>}
      <ul>{found.map((message, i) => <Found key={message.id} message={message} inRoom={!!roomId} before={found[i - 1]} />)}</ul>
      {!found.length && !error && <p className="quiet pad">{searching ? 'Searching…' : 'No message with that.'}</p>}
      {more && <More key={query} load={loadMore} />}
    </section>
  )
}

/** What was last looked for in each room, so that going back from a message leads to the results. */
const lastSearches = new WeakMap<ChatApi, Map<string, string>>()

const SearchRoom = ({roomId}: {roomId: string}) => {
  const chat = useWholeChat()
  const [query, setQuery] = useState(() => lastSearches.get(chat)?.get(roomId) ?? '')
  useEffect(() => {
    lastSearches.set(chat, (lastSearches.get(chat) ?? new Map()).set(roomId, query))
  }, [chat, roomId, query])
  return (
    <div>
      <input className="search" type="search" autoFocus placeholder="Search in this conversation" aria-label="Search in this conversation" value={query} onFocus={e => e.target.select()} onChange={e => setQuery(e.target.value)} />
      <Results query={query.trim()} roomId={roomId} />
    </div>
  )
}

export const searchMessagesFeature = [
  searchSectionsFacet.of({id: 'messages', Component: Results}),
  actionsFacet.of({
    about: 'openRoom', id: 'search-room', label: 'Search in the conversation', listedAs: 'Search in the conversation. Again: the browser’s own search', group: 'Reading', keys: 'Mod+F',
    applies: () => readRoute(location.hash).panel !== 'search',
    run: ({roomId, threadId, open}) => open(panelHref(roomId, 'search', undefined, threadId)),
  }),
  panelsFacet.of({id: 'search', title: 'Search', fromAbout: true, beside: true, Component: SearchRoom}),
]

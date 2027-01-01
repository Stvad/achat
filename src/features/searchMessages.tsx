import {useEffect, useMemo, useRef, useState} from 'react'
import {useChat, useChatData, useWholeChat} from '@/app/context'
import {panelsFacet, searchSectionsFacet, actionsFacet} from '@/app/extensionPoints'
import {messageHref, panelHref, useRoute, routeNow} from '@/app/route'
import {When} from '@/app/When'
import type {ChatApi, FoundMessage, SearchPage, SearchReach} from '@/chat/api'
import {markMatches} from './searchHighlight'
import {useAttempt} from './useAttempt'
import './searchMessages.css'

const TYPING_MS = 250

const LIMITS: Record<Exclude<SearchReach, 'everything'>, string> = {
  'still-reading': 'Older messages are still being read on this device, so some may be missing.',
  'some-unreadable': 'Part of the history couldn’t be read, so some may be missing.',
  full: 'Only the newest messages count here. This device has reached the limit it keeps.',
}

/** `answered` once a search is done. If how far the index got still isn't known by then, something may be missing. */
export const Reach = ({answered}: {answered: boolean}) => {
  const reach = useChatData(chat => chat.search.index()?.reach, []) ?? (answered && 'still-reading')
  return reach && reach !== 'everything' ? <p className="reach quiet">{LIMITS[reach]}</p> : null
}

/** `paged` once more than the first page is shown. */
type State = SearchPage & {for: string; paged?: boolean; error?: string}
const NOTHING: State = {for: '', found: [], more: null}

const useSearch = (query: string, roomId?: string) => {
  const chat = useChat()
  const [state, setState] = useState<State>(NOTHING)
  const indexed = useChatData(c => c.search.index()?.changes, [])
  /** What further results are being loaded for. */
  const [growing, setGrowing] = useState<string | null>(null)
  // Starting over would take away the further pages someone is reading, or has asked for.
  const reading = (state.paged && state.for === query) || growing === query
  /** How many looks for these words have begun, and the last one that shows. Null while nothing may replace what shows. */
  const looks = useRef<{begun: number; shown: number} | null>(null)
  useEffect(() => {
    looks.current = query && !reading ? {begun: 0, shown: 0} : null
    return () => { looks.current = null }
  }, [chat, query, roomId, reading])
  useEffect(() => {
    const its = looks.current
    if (!its) return
    const timer = setTimeout(() => {
      const mine = ++its.begun
      // The next look can begin before this one is done, again and again. So only what's older than what shows is dropped.
      const show = (next: (now: State) => State) => {
        if (looks.current !== its || mine < its.shown) return
        its.shown = mine
        setState(next)
      }
      chat.search.messages(query, {roomId}).then(
        page => show(() => ({for: query, ...page})),
        (e: Error) => show(now => (now.for === query ? now : {for: query, found: [], more: null, error: e.message})),
      )
    }, TYPING_MS)
    return () => clearTimeout(timer)
  }, [chat, query, roomId, indexed, reading])
  const loadMore = async () => {
    const {more: read} = state
    if (!read) return
    setGrowing(query)
    const {found, more} = await read().finally(() => setGrowing(null))
    setState(now => {
      if (now.more !== read) return now // another search came between
      const known = new Set(now.found.map(({id}) => id)) // a new message moves the others down
      return {...now, found: [...now.found, ...found.filter(({id}) => !known.has(id))], more, paged: true}
    })
  }
  return {...state, searching: state.for !== query, loadMore}
}

/** The chat's name stands over the first of those from it, unless there's only one chat. */
const Found = ({message, inRoom, isShown, before}: {message: FoundMessage; inRoom: boolean; isShown: boolean; before: FoundMessage | undefined}) => {
  const parts = useMemo(() => markMatches(message.body, message.matched), [message])
  const chatName = message.roomName || 'A chat that isn’t in the list'
  return (
    <li>
      {!inRoom && before?.roomId !== message.roomId && <h4>{chatName}</h4>}
      <a href={messageHref(message.roomId, message.id)} aria-current={isShown || undefined}>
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
  const {at} = useRoute()
  if (!query) return null
  return (
    <section className="found" aria-label="Messages" aria-busy={searching}>
      <h3>Messages</h3>
      <Reach answered={!searching} />
      {error && <p className="error pad" role="alert">{error}</p>}
      <ul>{found.map((message, i) => <Found key={message.id} message={message} inRoom={!!roomId} isShown={!!roomId && message.id === at} before={found[i - 1]} />)}</ul>
      {!found.length && !error && <p className="quiet pad">{searching ? 'Searching…' : 'No message with that.'}</p>}
      {more && <More key={query} load={loadMore} />}
    </section>
  )
}

/** The results of the search in a conversation, as far as the focus is in that search: in its text box or on a result. */
const resultsHere = (): {at: number; results: readonly HTMLElement[]; box: HTMLElement | null} | null => {
  const page = document.activeElement?.closest('[data-panel=search]')
  const results = [...page?.querySelectorAll<HTMLElement>('.found li > a') ?? []]
  const [box, at] = [page?.querySelector<HTMLElement>('input.search') ?? null, results.indexOf(document.activeElement as HTMLElement)]
  return results.length > 0 && (at >= 0 || document.activeElement === box) ? {at, results, box} : null
}
const step = (by: 1 | -1) => () => {
  const {at, results, box} = resultsHere()!
  const next = at + by < 0 ? box : results[at + by]
  next?.focus()
  next?.scrollIntoView({block: 'nearest'})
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
    applies: () => routeNow().panel !== 'search',
    run: ({roomId, threadId, open}) => open(panelHref(roomId, 'search', undefined, threadId)),
  }),
  actionsFacet.of({about: 'openRoom', id: 'next-result', label: 'Next result of the search', group: 'Reading', keys: 'ArrowDown', repeats: true, notIn: ['jump', 'shortcuts'], applies: () => resultsHere() !== null, run: step(1)}),
  actionsFacet.of({about: 'openRoom', id: 'previous-result', label: 'Previous result of the search', group: 'Reading', keys: 'ArrowUp', repeats: true, notIn: ['jump', 'shortcuts'], applies: () => (resultsHere()?.at ?? -1) >= 0, run: step(-1)}),
  panelsFacet.of({id: 'search', title: 'Search', fromAbout: true, beside: true, Component: SearchRoom}),
]

import {useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent} from 'react'
import {arrangeRooms} from '@/app/arrangeRooms'
import {Contributions} from '@/app/Boundary'
import {useFacet, useIsOfPerson, useWholeChat} from '@/app/context'
import {keyOf, searchSectionsFacet} from '@/app/extensionPoints'
import {Picture, RoomPicture} from '@/app/Picture'
import {readRoute, roomHref, screenHref} from '@/app/route'
import {inOrder} from '@/app/actions'
import {askTogether, goTo, isComposing, labelHere, showCombination, useReached, useShortcuts, type Bound, type KeyAction} from '@/app/shortcuts'
import {isTooSoon, settle} from '@/app/settled'
import type {ChatApi, Person, RoomSummary} from '@/chat/api'
import {findActions} from './findActions'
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

interface Offered extends Bound {
  label: string
}
/** Something to see. An extension could give its action a name of invisible signs. */
const SEEN = /[^\p{C}\p{M}\p{Z}\p{Default_Ignorable_Code_Point}\u2800]/u
/** What can be done where the person was, in the order of menus. Asked once, when it opens: an extension can take its
 *  time to answer. */
const useOffered = (): readonly Offered[] => {
  const reached = useReached()
  const shortcuts = useShortcuts()
  const [offered] = useState(() => (reached ? askTogether(() => inOrder(shortcuts.toSorted((a, b) => a.nth - b.nth).map(bound => ({...bound.action, bound}))).map(({bound}) => bound).flatMap((bound): Offered[] => {
    const label = bound.action.notIn?.includes('jump') ? null : labelHere(bound.action, reached.here)
    return label !== null && SEEN.test(label) ? [{...bound, label}] : []
  })) : []))
  return offered
}

const ABOUT: Partial<Record<KeyAction['about'], string>> = {message: 'The message', writing: 'What you’re writing', room: 'This conversation', openRoom: 'This conversation'}
const [FOR_GOOD, HINT] = [', can’t be undone', 'jump-hint']
interface Entries {
  offered: readonly Offered[]
  onPick: (one: Offered, event: Event) => void
  /** Keeps Enter in the text box from taking them: they have to be gone to first. */
  asks?: boolean
}
const Actions = ({offered, asks, onPick}: Entries) => offered.map(one => (
  <li key={keyOf(one.action)}><button className={one.action.destructive ? 'jump-to destructive' : 'jump-to'} data-action={keyOf(one.action)} data-asks={asks} onClick={({nativeEvent}) => onPick(one, nativeEvent)}>
    <span className="room-name">{one.label}</span><small className="quiet">{ABOUT[one.action.about]}{one.action.destructive && <span className="unseen">{FOR_GOOD}</span>}</small>
    {one.combinations[0] && <kbd aria-hidden>{showCombination(one.combinations[0])}</kbd>}
  </button></li>
))
/** Rows of a kind that Enter leaves out. What it takes comes after them, and has to be in sight. */
const FEW = 3
const Few = ({offered, onPick, more = 'More'}: Omit<Entries, 'asks'> & {more?: string}) => {
  /** The list, once all of it is wanted. */
  const [opened, setOpened] = useState<Element | null>(null)
  useLayoutEffect(() => {
    if (!opened) return
    // One of the rest takes the place of the button, and the second half of a double tap or of two Enters isn't for that.
    settle(opened)
    opened.children[FEW - 1].querySelector('button')!.focus()
  }, [opened])
  const shown = opened || offered.length <= FEW ? offered.length : FEW - 1
  return (
    <ul onClickCapture={event => { if (isTooSoon(event.currentTarget, event)) event.stopPropagation() }}>
      <Actions offered={offered.slice(0, shown)} asks onPick={onPick} />
      {shown < offered.length && <li><button className="jump-to" data-asks onClick={({currentTarget}) => setOpened(currentTarget.closest('ul'))}>{more}</button></li>}
    </ul>
  )
}
/** What extensions add can call itself anything, so it doesn't stand among achat's own. */
const FromExtensions = ({title, ...entries}: Entries & {title: string}) => entries.offered.length > 0 && <section aria-label={title}><h3>{title}</h3>{entries.asks ? <Few {...entries} /> : <ul><Actions {...entries} /></ul>}</section>

/** Goes to a conversation, a person or a message by a few letters of it, or does something by a word of what it's called. */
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
  const reached = useReached()
  const actions = useOffered()
  const isOfPerson = useIsOfPerson()
  const found = (isIn: (one: Offered) => boolean) => findActions(actions.filter(isIn), query)
  const ours = found(({action, ofRoom}) => !ofRoom && !isOfPerson(action))
  const [usual, forGood] = [ours.filter(({action}) => !action.destructive), ours.filter(({action}) => action.destructive)]
  const [mine, theirs] = [found(({action, ofRoom}) => !ofRoom && isOfPerson(action)), found(({ofRoom}) => ofRoom)]
  const [mineUsual, mineForGood] = [mine.filter(({action}) => !action.destructive), mine.filter(({action}) => action.destructive)]
  const hasMore = forGood.length + mineForGood.length + theirs.length > 0
  const pick = ({action, label}: Offered, event: Event) => {
    close() // first, because nothing outside can take the focus while it's open
    reached!.run(action, label, event)
  }
  const box = useRef<HTMLInputElement>(null)
  const results = useRef<HTMLDivElement>(null)
  // Not those for what was typed before: a busy section still shows them.
  const choices = () => [...results.current!.querySelectorAll<HTMLElement>('a[href], button')].filter(choice => !choice.closest('[aria-busy=true]'))

  /** What Enter takes from the text box, which stands for it: the arrows go on from there, up to those that Enter leaves out. */
  const firstOf = (all: readonly HTMLElement[]) => all.find(choice => !choice.dataset.asks)

  const onKeyDown = (event: KeyboardEvent) => {
    if (isComposing(event.nativeEvent) || event.metaKey || event.ctrlKey || event.altKey) return
    const all = choices()
    const isInBox = !all.includes(document.activeElement as HTMLElement)
    const move = {ArrowDown: 1, ArrowUp: -1}[event.key]
    const first = firstOf(all)
    if (move) {
      event.preventDefault()
      const places = first ? all.map(choice => (choice === first ? box.current! : choice)) : [box.current!, ...all]
      const at = isInBox || document.activeElement === first ? places.indexOf(box.current!) : places.indexOf(document.activeElement as HTMLElement)
      places[Math.max(0, Math.min(at + move, places.length - 1))].focus()
    } else if (event.key === 'Enter' && isInBox) {
      event.preventDefault()
      const action = [...usual, ...mineUsual].find(one => first?.dataset.action === keyOf(one.action))
      // A click that code makes isn't the person's, and an extension could send nothing.
      if (action) pick(action, event.nativeEvent)
      else first?.click()
    } else if (event.key.length === 1 && event.key !== ' ' && !isInBox) box.current!.focus() // what's typed goes there
  }
  return (
    <div className="jump" onKeyDown={onKeyDown} onClickCapture={event => {
      const link = (event.target as Element).closest<HTMLAnchorElement>('a[href^="#"]')
      if (!link || event.metaKey || event.ctrlKey || event.shiftKey) return
      event.preventDefault()
      close() // first, because nothing outside can take the focus while it's open
      goTo(link.getAttribute('href')!)
    }}>
      <input className="search" type="search" ref={box} autoFocus placeholder="A conversation, person, message or action" aria-label="Go to a conversation, person or message, or find an action"
        autoCapitalize="off" autoCorrect="off" spellCheck={false} value={text} onChange={event => setText(event.target.value)}
        onFocus={() => { if (results.current) firstOf(choices())?.scrollIntoView({block: 'nearest'}) }} // the arrows may have led away from it
        aria-describedby={hasMore ? HINT : undefined} />
      {hasMore && <p id={HINT} className="unseen">Enter doesn’t take what can’t be undone or comes from the conversation’s extensions. Go to it with the arrow keys.</p>}
      <div className="jump-results" ref={results}>
        <ul>
          {offered.map(room => (
            <li key={room.id}><a className="jump-to" href={roomHref(room.id)}>
              <RoomPicture room={room} /><span className="room-name">{room.name}</span>
              {room.unread > 0 && <span className="badge" aria-label={`${room.unread} unread`}>{room.unread > 99 ? '99+' : room.unread}</span>}
            </a></li>
          ))}
          {address && <li><a className="jump-to" href={screenHref('join', query)}><span className="room-name">Open {query}</span></a></li>}
          <Actions offered={usual} onPick={pick} />
        </ul>
        <FromExtensions title="From your extensions" offered={mineUsual} onPick={pick} />
        {/* These come before what's still being looked for. Nothing that arrives later can move them under someone's finger. */}
        <Few key={`for good ${query}`} offered={[...forGood, ...mineForGood]} more="More that can’t be undone" onPick={pick} />
        <FromExtensions key={`theirs ${query}`} title="From extensions of this conversation" offered={theirs} asks onPick={pick} />
        <ul className="jump-later">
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

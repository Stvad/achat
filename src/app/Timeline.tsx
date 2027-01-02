import {useCallback, useDeferredValue, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type RefObject} from 'react'
import type {ChatApi, Message} from '@/chat/api'
import {isSomebodyThere, watchAttendance} from './attendance'
import {useAway} from './away'
import {forgetNewestJump, useChat, useChatData, useJump, useJumpTarget, useMove, useWholeChat} from './context'
import {useDrawnPart} from './drawnPart'
import type {TimelineWays} from './extensionPoints'
import type {Jump} from './jumps'
import {useKeepPlace} from './keepPlace'
import {uncovered} from './leave'
import {MessageList} from './MessageList'
import {LANDING_MS, useOpening} from './opening'
import {hrefNow, roomHref, routeNow} from './route'
import {Undrawn} from './Undrawn'
import {BeforeDrawing, placeIn, rowOf, useSteadyScroll, type Place, type Scroller} from './steadyScroll'
import {GO_TO_NEWEST, WENT_FAR} from './shortcuts/focus'
import {afterTaps, useStill} from './still'
import {TimelineButtons} from './TimelineButtons'
import {RETRY_MS, useTryAgain} from './tryAgain'
import {furthest, isMoreBelow, readable, readingFrom} from './seen'
import {useSeen, type SeenTracker} from './useSeen'
import {useWaysBack} from './waysBack'

const AHEAD_PX = 600

/** For what's placed by the conversation's edges from within a message, such as the bar at one: `--conversation` in the stylesheets. */
const useWidth = (scroller: Scroller) => useEffect(() => {
  const el = scroller.current!
  const observer = new ResizeObserver(() => el.style.setProperty('--conversation', `${el.clientWidth}px`))
  observer.observe(el)
  return () => observer.disconnect()
}, [scroller])

/** Loads another page whenever `marker`, above the first message or below the last, comes near the visible part. */
export const usePages = (scroller: RefObject<Element | null>, marker: RefObject<Element | null>, more: boolean, load: () => Promise<void>) => {
  const [pages, setPages] = useState(0)
  /** What was loaded shows only after a tap (`useStill`), and the marker stays in sight until then. */
  const shown = useStill(pages)
  const [error, setError] = useState('')
  const latest = useRef(load)
  useEffect(() => { latest.current = load })

  useEffect(() => {
    if (!more || error) return
    let asked = false
    const observer = new IntersectionObserver(async entries => {
      if (!entries.at(-1)!.isIntersecting || asked) return // as in `useNearView`
      asked = true
      try {
        await latest.current()
        setPages(n => n + 1)
      } catch (e) {
        setError((e as Error).message)
      }
    }, {root: scroller.current, rootMargin: `${AHEAD_PX}px 0px`})
    observer.observe(marker.current!)
    return () => observer.disconnect()
    // An observer reports only changes, so each page needs a new one: a page of joins and
    // leaves adds nothing visible and leaves the marker where it was.
  }, [scroller, marker, more, error, shown])

  const retry = useCallback(() => setError(''), [])
  useTryAgain(error, retry)
  return {failed: more && !!error, retry}
}

type Steady = ReturnType<typeof useSteadyScroll>

const READ_PAUSE_MS = 500
const isSent = ({status}: Message) => status === 'sent'

/** Tells the server how far the person has read: everything at the bottom, otherwise the last message
 *  on screen. Not until `ready`: before the view has gone where it should, nothing on it has been read. And not past a mention
 *  of them that they jumped over (`seen`), or no device would tell of it any more. */
const useMarkRead = (roomId: string, {atBottom, away, isLost}: Steady, messages: readonly Message[], {ready, unreadFrom, seen, heldAt, isMarked}: {ready: boolean; unreadFrom: string | null; seen: SeenTracker; heldAt: string | null; isMarked: boolean}) => {
  const chat = useChat()
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  /** When the last message was sent that is known to be read. Null until that's known: then only
   *  reaching the bottom says something, because there may be unread ones above what's on screen. */
  const readTo = useRef<number | null>(null)
  /** The first unread message that was reckoned with there. */
  const begun = useRef<string | null>(null)
  useLayoutEffect(() => { if (isMarked) begun.current = null }, [isMarked]) // it can be the same one again
  const latest = useRef(messages)
  useEffect(() => { latest.current = messages })
  /** Something has changed that isn't drawn yet. */
  const waits = useRef(false)

  const [failures, setFailures] = useState(0)
  const read = useCallback(() => {
    if (!ready || isLost() || !isSomebodyThere()) return
    const all = latest.current
    // Or it would be told of what nobody has seen: what was missed can come into the middle, and one can turn into a mention.
    waits.current = chat.messages(roomId) !== all
    if (waits.current) return
    const most = readable(all, seen.get())
    // The end is said to be there a little earlier, and one that's new can still be below.
    if (atBottom.current && most === all.length && !isMoreBelow(all, seen.get())) {
      readTo.current = all.findLast(isSent)?.sentAt ?? null
      return void chat.reading.markRead(roomId).catch(() => setFailures(n => n + 1))
    }
    const firstUnread = unreadFrom === null ? undefined : all.find(({eventId}) => eventId === unreadFrom)
    if (firstUnread && begun.current !== unreadFrom) { // also behind what was read, after somebody marked it as unread
      begun.current = unreadFrom
      readTo.current = firstUnread.sentAt - 1
    }
    readTo.current ??= readingFrom(seen.get())
    const before = readTo.current
    if (before === null) return
    const message = all.slice(0, Math.min(most, furthest(all, seen.get()))).findLast(isSent)
    if (!message || message.sentAt <= before) return
    readTo.current = message.sentAt
    chat.reading.markRead(roomId, message).catch(() => {
      readTo.current = before
      setFailures(n => n + 1)
    })
  }, [chat, roomId, atBottom, isLost, ready, unreadFrom, seen])

  const lastId = messages.at(-1)?.id
  // The count can come after the message, and be what shows that something is still unread.
  const unread = useChatData(c => c.room(roomId)?.unread ?? 0, [roomId])
  useEffect(() => {
    if (!failures) return
    const retry = setTimeout(read, RETRY_MS)
    return () => clearTimeout(retry)
  }, [failures, read])
  useEffect(() => {
    read()
    return watchAttendance(read)
  }, [read, lastId, unread, heldAt]) // a mention that held it can have been deleted
  // Nothing else has to change with that.
  useEffect(() => { if (waits.current) read() }, [read, messages])
  // At once, because someone may leave as soon as they've reached the end.
  useEffect(() => { if (!away) read() }, [read, away])
  useEffect(() => () => clearTimeout(timer.current), [])
  // What's true when the time is up counts, not what was true before.
  const now = useRef(read)
  useLayoutEffect(() => { now.current = read })
  const readSoon = useCallback(() => {
    clearTimeout(timer.current)
    timer.current = setTimeout(() => now.current(), READ_PAUSE_MS)
  }, [])
  // Also when it turns out what was read elsewhere, without anybody scrolling.
  useEffect(() => seen.subscribe(readSoon), [seen, readSoon])
  return readSoon
}

const flash = (row: Element) => row.animate({backgroundColor: ['var(--mine)', 'transparent']}, {duration: 1600, easing: 'ease-in'})

/** To a place before, not to a message that somebody asked for. */
const isWayBack = ({top}: Jump) => top !== undefined

/** Goes to the message someone asked to see. If that isn't in this list, the room changes to the one where it is. */
const useJumping = (roomId: string, scroller: Scroller, messages: readonly Message[], {atBottom, here: rowsHere, goTo, goToBottom}: Steady, leaveFor: (row: HTMLElement, goesOn?: boolean) => void, drawBackTo: (id: string) => void) => {
  const chat = useChat()
  const {here} = chat.around
  const move = useMove()
  const {jump, done, ask, origins} = useJumpTarget(roomId)
  /** Only in an older place. The jump can lead out of it again. */
  const [cameFrom] = useState(here === null ? undefined : jump?.cameFrom)
  const goElsewhere = useJump()
  const [failed, setFailed] = useState<{jump: Jump; isQuiet?: boolean} | null>(null)
  const [target, setTarget] = useState<{jump: Jump; id: string} | null>(null)
  // Only once the failure is known here, or the view would count as read for a moment.
  useEffect(() => { if (failed) done(failed.jump) }, [failed, done])
  useEffect(() => () => { if (jump) done(jump) }, [jump, done]) // left before it was found
  /** The one of many that it began with was before this one. */
  const goesOn = useRef(false)
  useLayoutEffect(() => {
    if (!jump?.isOfMany || here !== null) return
    goesOn.current = origins.has(roomId)
    const place = placeIn(rowsHere())
    if (!goesOn.current && place) origins.set(roomId, place)
  }, [jump, here, origins, roomId, rowsHere])
  useEffect(() => {
    if (!jump) return
    const {eventId} = jump
    if (eventId === null) {
      goToBottom()
      return done(jump)
    }
    let stale = false
    const from = hrefNow()
    setFailed(null)
    chat.history.find(roomId, eventId).then(async ({id, around}) => {
      if (around !== here) await uncovered(from)
      if (stale) return
      if (around !== here) {
        // From one older place to another, the way back stays the first one's.
        const place = here !== null ? cameFrom : jump.isOfMany ? origins.get(roomId) : placeIn(rowsHere())
        return move(roomId, around, {...jump, cameFrom: jump.fromHere ? place : undefined})
      }
      drawBackTo(id)
      setTarget({jump, id})
    }, async () => {
      if (stale) return
      if (eventId === here) return move(roomId, null, jump) // without it there's no older place
      // The server may have been too slow to say that it's in a thread. By now it's here.
      const threadId = chat.threads.here === null && !isWayBack(jump) ? await chat.threads.of(roomId, eventId) ?? null : null
      if (stale) return
      setFailed({jump, isQuiet: threadId !== null})
      if (threadId === null) return
      void goElsewhere(roomId, eventId, {replace: true})
    })
    return () => { stale = true }
  }, [chat, here, roomId, jump, done, goElsewhere, move, drawBackTo, goToBottom, rowsHere, cameFrom, origins])
  const landing = target?.jump === jump ? target : null
  useLayoutEffect(() => {
    const row = landing && rowOf(scroller, landing.id)
    if (!row) return
    const {fromHere, isOfMany, top} = landing.jump
    if (fromHere) leaveFor(row, isOfMany && goesOn.current)
    else goTo(row, top ?? 'middle')
    if (!isWayBack(landing.jump)) flash(row)
    else if (atBottom.current) goToBottom() // what came meanwhile may be just below the edge
    done(landing.jump)
  }, [scroller, landing, messages, atBottom, goTo, goToBottom, leaveFor, done])
  useEffect(() => {
    if (!landing) return
    return afterTaps(() => LANDING_MS, () => setFailed({jump: landing.jump}))
  }, [landing])
  useEffect(() => {
    if (!failed) return
    const timer = setTimeout(() => setFailed(null), RETRY_MS)
    return () => clearTimeout(timer)
  }, [failed])
  /** For one that's loaded. */
  const goToFound = useCallback((eventId: string) => {
    drawBackTo(eventId)
    ask({roomId, eventId})
  }, [roomId, drawBackTo, ask])
  /** For somebody who does something else instead of waiting. */
  const callOff = useCallback(() => {
    forgetNewestJump()
    if (jump) done(jump)
  }, [jump, done])
  return {jump, failed: failed !== null, callOff, notFound: failed !== null && !failed.isQuiet && !isWayBack(failed.jump), cameFrom, goToFound}
}

/** Calls `act` when something is sent there from now on. */
const useWhenSent = (roomId: string, chat: ChatApi, act: () => void) => {
  const sending = useSyncExternalStore(chat.subscribe, () => {
    const last = chat.messages(roomId).at(-1)
    return last && (last.mine && ['sending', 'waiting'].includes(last.status) ? last.id : '')
  })
  /** One can still be on its way from before. Unknown until the room has loaded. */
  const before = useRef<string>(undefined)
  const latest = useRef(act)
  useEffect(() => { latest.current = act })
  useEffect(() => {
    if (sending === undefined) return
    before.current ??= sending
    if (sending && sending !== before.current) latest.current()
  }, [sending])
}

/** What someone looking at old messages needs to get back to the newest. */
const useWayToNewest = (roomId: string) => {
  const {here} = useChat().around
  const wholeChat = useWholeChat()
  const move = useMove()
  const [isGoing, setIsGoing] = useState(false)
  return {
    /** To what was just sent. */
    toSent: () => move(roomId, null, {eventId: null}),
    /** To a place there. Without one it's as when the room is opened, so at the first unread message. */
    leave: useCallback((to?: Place) => move(roomId, null, to ?? null), [move, roomId]),
    isGoing,
    /** Goes on reading there from the last message here. */
    goOn: async (last: Message | undefined) => {
      setIsGoing(true)
      const from = hrefNow()
      const eventId = last?.eventId ?? null
      const isThere = eventId !== null && await wholeChat.history.loadBackTo(roomId, eventId).then(() => true, () => false)
      await uncovered(from)
      if (routeNow().around === here) move(roomId, null, isThere ? {eventId} : null)
      else setIsGoing(false)
    },
  }
}

export const Timeline = ({roomId, covered}: {roomId: string; covered: boolean}) => {
  const chat = useChat()
  const wholeChat = useWholeChat()
  const loaded = useChatData(c => c.messages(roomId), [roomId])
  /** Those that are drawn. During a tap, `loaded` can be ahead of it. */
  const messages = useStill(loaded)
  const older = useChatData(c => c.history.hasOlder(roomId), [roomId])
  const newer = useChatData(c => c.history.hasNewer(roomId), [roomId])
  const isOld = chat.around.here !== null
  const isCutOff = useChatData(c => c.history.isCutOff(roomId), [roomId])
  const before = useChatData(c => c.replaced.before(roomId), [roomId])
  const scroller = useRef<HTMLDivElement>(null)
  useWidth(scroller)
  const [top, bottom] = [useRef<HTMLLIElement>(null), useRef<HTMLLIElement>(null)]
  const {part, rest, drawMore, drawBackTo} = useDrawnPart(messages)
  const {isAway, isUnattended} = useAway()
  /** Not during a tap. All of it can come at once afterwards, as after being away. */
  const isAllDrawn = messages === loaded
  const steady = useSteadyScroll(scroller, part, !isOld, isAway || !isAllDrawn)
  const {away, lost, goToBottom, settle, look} = steady
  const {canGoBack, leaveFor, goBack, forgetReached} = useWaysBack(steady, part)
  const {jump, failed, callOff, notFound, cameFrom, goToFound} = useJumping(roomId, scroller, part, steady, leaveFor, drawBackTo)
  // Until it's at its message, an older place is at its first one, where nobody has asked for more.
  const [isPlaced, setPlaced] = useState(!isOld || !jump)
  useEffect(() => { if (!jump) setPlaced(true) }, [jump])
  const pages = usePages(scroller, top, isPlaced && (older || rest.length > 0), async () => {
    drawMore()
    if (rest.length === 0) await chat.history.loadOlder(roomId)
  })
  const newerPages = usePages(scroller, bottom, isPlaced && newer, () => chat.history.loadNewer(roomId))
  const [late, setLate] = useState<Place | null>(null)
  const isMarked = useChatData(c => c.room(roomId)?.markedUnread ?? false, [roomId]) && chat.threads.here === null
  const {isForJump, showing, unreadFrom, line, isCurrent, search, marks, ahead, sure, counts, vouch, doubt, clear: clearLine} = useOpening(roomId, scroller, part, steady, {jumping: jump !== null, goingBack: late !== null, failed, isMarked, isAway: isAway && !isOld, isUnattended, isAllDrawn})
  // Moving it from above what's on the screen to below leaves the list as high as it was, so nothing else tells of that.
  useLayoutEffect(settle, [settle, line])
  // Again whenever the view is to go there, because the list may have started anew since it was found first.
  useLayoutEffect(() => { if (unreadFrom) drawBackTo(unreadFrom) }, [unreadFrom, ahead, drawBackTo])
  const stay = useKeepPlace(roomId, scroller, part, steady, {late, setLate, drawBackTo, doubt, jumping: jump !== null})
  const settled = showing && !lost
  const isInUse = !isOld && settled && !jump && !failed && !covered
  const isLooking = isInUse && counts
  const ready = isLooking && sure
  const {tracker: seen, update: lookAgain, finish, heldAt} = useSeen(roomId, scroller, messages, {ready: isLooking, isPlaceLost: steady.isLost, leaps: steady.leaps, mayAsk: isLooking || (isInUse && isCurrent), unreadFrom, isCurrent, search, marks})
  const readSoon = useMarkRead(roomId, steady, messages, {ready, unreadFrom, seen, heldAt, isMarked})

  /** Since the jump was asked for. What was scrolled before can go on by itself for a while. */
  const hasActed = useRef(false)
  useLayoutEffect(() => { hasActed.current = false }, [jump])
  const onAct = () => {
    hasActed.current = true
    vouch()
  }
  const onScroll = () => {
    // Before there's a jump, the last thing that was done is the tap that asked for it.
    if (steady.onScroll() && jump && hasActed.current && !isForJump) callOff()
    forgetReached()
    lookAgain()
    readSoon()
  }
  const {leave, goOn, isGoing, toSent} = useWayToNewest(roomId)
  // What's sent shows only among the newest, so nobody wants to be led away from there any more.
  useWhenSent(roomId, isOld ? wholeChat : chat, () => {
    if (isOld) return toSent()
    callOff()
  })
  // Each says that the person has done something here.
  const goToNewest = useCallback(() => {
    if (isOld) return leave()
    callOff()
    vouch()
    goToBottom()
    finish()
  }, [isOld, leave, callOff, vouch, goToBottom, finish])
  const jumpTo = useJump()
  const ways: TimelineWays = {
    goToNewest,
    goBack: () => {
      if (!canGoBack) return leave(cameFrom)
      callOff()
      vouch()
      goBack()
    },
    goTo: ({eventId}) => {
      vouch()
      if (eventId !== null && loaded.some(known => known.eventId === eventId)) goToFound(eventId)
    },
    goToId: async eventId => {
      vouch()
      await jumpTo(roomId, eventId)
      return true
    },
  }
  useEffect(() => {
    const el = scroller.current!
    el.addEventListener(GO_TO_NEWEST, goToNewest)
    return () => el.removeEventListener(GO_TO_NEWEST, goToNewest)
  }, [goToNewest])
  const {leaps} = steady
  useEffect(() => {
    const el = scroller.current!
    const leap = () => { leaps.current++ }
    el.addEventListener(WENT_FAR, leap)
    return () => el.removeEventListener(WENT_FAR, leap)
  }, [leaps])

  const last = messages.at(-1)
  const newest = loaded.at(-1)
  const sending = newest?.mine && ['sending', 'waiting'].includes(newest.status) ? newest.id : null
  /** Unknown until the conversation has loaded. One can be on its way then from before, or have been written while it was loading. */
  const [wasSending, setWasSending] = useState<string | null>()
  const [openedAt] = useState(() => Date.now())
  /** What was just sent, until the view goes there. It can have been sent before it's drawn. */
  const [justSent, setJustSent] = useState<string | null>(null)
  if (newest && sending !== wasSending) {
    setWasSending(sending)
    if (sending && (wasSending !== undefined || newest.sentAt >= openedAt)) setJustSent(sending)
  }
  useLayoutEffect(() => { if (jump) setJustSent(null) }, [jump]) // asked for later than that was sent
  // Something else could get its id later.
  useEffect(() => (justSent === null ? undefined : afterTaps(() => LANDING_MS, () => setJustSent(null))), [justSent])
  const sentKind = justSent === null ? undefined : messages.find(({id}) => id === justSent)?.kind
  useLayoutEffect(() => {
    if (sentKind === undefined) return
    setJustSent(null)
    const isDone = clearLine(sentKind !== 'm.notice') // which can be an extension's, that answers by itself
    stay()
    goToBottom()
    if (isDone) finish()
  }, [sentKind, goToBottom, clearLine, stay, finish])

  return (
    <div className="timeline-frame">
      <BeforeDrawing look={look} />
      <div className="timeline" ref={scroller} onScroll={onScroll} onPointerDown={onAct} onWheel={onAct} onKeyDown={onAct} data-opening={settled ? undefined : ''} data-away={(settled && away) || undefined}>
        <ol>
          <li ref={top} className="edge">
            {pages.failed ? <button className="chip" onClick={pages.retry}>Couldn’t load older messages. Retrying…</button> : older || rest.length > 0 ? 'Loading…' : isCutOff ? 'You can’t see how this thread began' : chat.threads.here ? 'Start of the thread' : before ? <a href={roomHref(before)}>Older messages are in the room before this one</a> : 'Start of the conversation'}
          </li>
          <Undrawn messages={useDeferredValue(rest, [])} onFound={goToFound} />
          <MessageList roomId={roomId} messages={part} rest={rest} unreadFrom={line} />
          {isOld && (
            <li ref={bottom} className="edge">
              {newerPages.failed ? <button className="chip" onClick={newerPages.retry}>Couldn’t load newer messages. Retrying…</button> : newer ? 'Loading…'
                : <button className="chip" disabled={isGoing} onClick={() => void goOn(last)}>Go on to the newest messages</button>}
            </li>
          )}
        </ol>
      </div>
      {settled && <TimelineButtons roomId={roomId} messages={messages} seen={seen} away={away} canGoBack={canGoBack || cameFrom !== undefined} ways={ways} />}
      {notFound ? <p className="toast" role="status">Couldn’t find that message.</p> : (jump || !settled) && <p className="toast waiting" role="status">Loading messages…</p>}
    </div>
  )
}

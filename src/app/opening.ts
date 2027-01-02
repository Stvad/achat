import {useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject} from 'react'
import type {Message} from '@/chat/api'
import {TOUCHES} from './attendance'
import {useChat, useChatData} from './context'
import {afterTaps, useStill} from './still'
import {TOP_GAP_PX, type useSteadyScroll} from './steadyScroll'

/** How long someone may look at an empty screen. */
export const PATIENCE_MS = 4000
/** For a message to be drawn, once it's loaded. */
export const LANDING_MS = 1000
/** When a thread couldn’t be opened. */
export const ASK_AGAIN_MS = 5000
/** After a short sleep nobody knows yet that there was one, and what it held up comes a moment later. */
export const WAKE_MS = 1500

/** What was in the list, and whether that was all from the beginning on. */
interface Before { messages: readonly Message[]; isWhole: boolean }
interface Opening {
  /** Once true it stays so, or the conversation would vanish in front of somebody. */
  showing: boolean
  searching: boolean
  unreadFrom: string | null
  /** The message that the line is above: usually that one. */
  line: string | null
  /** Whether `unreadFrom` is from the last search. If that failed or isn't done, what was missed can be above it. */
  isCurrent: boolean
  /** Whether everything above what's on screen is known to have been read. */
  sure: boolean
  /** It was marked as unread while it was open, by another device or in the list. Being in sight here doesn't undo that. */
  marked: boolean
  /** Somebody was away, and it isn't over yet. It is once all that they missed is here, the first of it was found, and the
   *  view has gone where it should. What they had on the screen before is where they were reading, and `before` is what was in
   *  the list then: undefined if nobody knows, and missing until something has come. */
  absence: {before?: Before} | null
  /** Whether the view is still to go to the first unread message (`onward`: from the line it had), is where it
   *  should be, or stays because the person has done something. */
  view: 'ahead' | 'onward' | 'there' | 'theirs'
}
const SEARCHING: Opening = {showing: false, searching: true, unreadFrom: null, line: null, isCurrent: false, sure: false, marked: false, absence: null, view: 'there'}
const DONE: Opening = {showing: true, searching: false, unreadFrom: null, line: null, isCurrent: true, sure: true, marked: false, absence: null, view: 'theirs'}

/** Tells when the person does something, anywhere on the page: they may be writing, or following a quote from
 *  the thread beside it. */
export const useTouched = (listens: boolean, tell: () => void) => useEffect(() => {
  if (!listens) return
  TOUCHES.forEach(type => addEventListener(type, tell, {capture: true, passive: true}))
  return () => TOUCHES.forEach(type => removeEventListener(type, tell, {capture: true}))
}, [listens, tell])

/** Older ones than those here can be found, too. */
const isAbove = (messages: readonly Message[], id: string, other: string | null) => {
  const [here, there] = [id, other].map(one => messages.findIndex(({eventId}) => eventId === one))
  return here < there
}

/** They have just written that, so they stay with it. */
const isSending = (messages: readonly Message[]) => {
  const last = messages.at(-1)
  return !!last?.mine && (last.status === 'sending' || last.status === 'waiting')
}

const newestIn = (messages: readonly Message[]) => messages.findLast(({eventId, mine}) => eventId !== null && !mine)?.eventId ?? null

/** The first message of others that came after those from before, if that's further down than the first unread one. Not if that one has
 *  come meanwhile, too, between them or to the beginning: nobody has seen it. An older one can also only not have been loaded. */
const firstAfter = (messages: readonly Message[], before: Before, unreadFrom: string) => {
  const [known, unread] = [new Set(before.messages.map(({eventId}) => eventId)), messages.findIndex(({eventId}) => eventId === unreadFrom)]
  const isOlder = unread < messages.findIndex(({eventId}) => eventId !== null && known.has(eventId))
  if (!known.has(unreadFrom) && (before.isWhole || !isOlder)) return null
  const since = newestIn(before.messages)
  const from = messages.findIndex(({eventId}) => eventId === since)
  if (since !== null && from < 0) return null
  const first = messages.findIndex(({eventId, mine}, i) => i > from && eventId !== null && !mine)
  return first > unread ? messages[first].eventId : null
}

/** Nothing of others' has come since, wherever in between. */
const areAllIn = (before: readonly Message[], messages: readonly Message[]) => {
  const known = new Set(before.map(({eventId}) => eventId))
  return messages.every(({eventId, mine}) => mine || known.has(eventId))
}

const isInView = (row: Element, scroller: Element) => {
  const [{top, bottom}, frame] = [row.getBoundingClientRect(), scroller.getBoundingClientRect()]
  return top >= frame.top && bottom <= frame.bottom
}

const isLineInSight = (scroller: Element) => {
  const [line, frame] = [scroller.querySelector('.unread-line')?.getBoundingClientRect(), scroller.getBoundingClientRect()]
  return !!line && line.bottom > frame.top && line.top < frame.bottom
}

/** The view still stands where it was sent. */
const isAtLine = (scroller: Element, isSentTo: (row: HTMLElement) => boolean) => {
  const line = scroller.querySelector<HTMLElement>('.unread-line')
  return !!line && (isSentTo(line) || Math.abs(line.getBoundingClientRect().top - scroller.getBoundingClientRect().top - TOP_GAP_PX) < 2)
}

/**
 * Finds the first unread message when the room opens, and goes there. After a while, or once the
 * server refuses, it shows the end instead, and still goes there when it's found, unless the person has
 * done anything by then: that only draws the line. What was missed while achat was closed or offline can
 * arrive after the room has opened (`behind`), and then it searches again. So it does when it's marked as unread, and when
 * something came while somebody was `isAway`: whoever was at the end then is taken to the first message they missed, too.
 *
 * `sure` is false until that's settled, after giving up a lost place (`doubt`), and after such a mark: nothing counts as read
 * then until the person does something in the conversation (`vouch`).
 * `ahead` is true while the view is still to go to `unreadFrom`, which has to be drawn for that.
 * `jumping` skips the search, unless the message can't be found. While a lost place is still looked for (`goingBack`), the view
 * goes nowhere else, and then only if it wasn't found.
 */
export const useOpening = (roomId: string, scroller: RefObject<HTMLElement | null>, messages: unknown,
  {goTo, goToBottom, goOn, atBottom, isStopped, isSentTo}: Pick<ReturnType<typeof useSteadyScroll>, 'goTo' | 'goToBottom' | 'goOn' | 'atBottom' | 'isStopped' | 'isSentTo'>,
  {jumping, goingBack = false, failed, isMarked = false, isAway = false, isUnattended = false, isAllDrawn = true}: {jumping: boolean; goingBack?: boolean; failed: boolean; isMarked?: boolean; isAway?: boolean; isUnattended?: boolean; isAllDrawn?: boolean}) => {
  const chat = useChat()
  const [missed, setMissed] = useState(() => chat.reading.missed(roomId))
  const [behind, setBehind] = useState(missed !== null)
  // It can also fall behind while it's open.
  const isBehind = useChatData(c => c.history.isBehind(roomId), [roomId])
  /** Since it was last known whether something was missed. */
  const wasUnattended = useRef(isUnattended)
  useEffect(() => { if (isUnattended) wasUnattended.current = true }, [isUnattended])
  /** What was here before somebody was away. Nobody has seen what isn't drawn yet. */
  const before = useRef<Before>(undefined)
  const here = useChatData(c => c.messages(roomId), [roomId])
  const hasOlder = useChatData(c => c.history.hasOlder(roomId), [roomId])
  useEffect(() => { if (!isAway && !behind && isAllDrawn) before.current = {messages: here, isWhole: !hasOlder} }, [isAway, behind, isAllDrawn, here, hasOlder])
  const [opening, setOpening] = useState({...jumping ? DONE : SEARCHING, arrivals: 0, marks: 0})
  const change = useCallback((part: Partial<Opening>) => setOpening(now => ({...now, ...part})), [])
  const latest = useRef({isAway, isUnattended, isAllDrawn, here, jumping, behind, showing: opening.showing, wasAway: opening.absence !== null})
  useLayoutEffect(() => { latest.current = {isAway, isUnattended, isAllDrawn, here, jumping, behind, showing: opening.showing, wasAway: opening.absence !== null} })
  /** What was on the page when somebody last did something in the conversation. */
  const vouchedFor = useRef<readonly Message[] | null>(null)
  const vouch = useCallback(() => {
    if (!latest.current.showing) return
    vouchedFor.current = latest.current.isAllDrawn ? latest.current.here : null
    setOpening(now => (now.sure && !now.marked ? now : {...now, sure: true, marked: false}))
  }, [])
  /** The view has gone where it should, or can't. */
  const arrive = useCallback((part: Partial<Opening> = {}) => setOpening(now => ({...now, ...part, view: 'there'})), [])
  // Noticed while drawing: in an effect, what came with the mark would count as read first. It has a state of its own, because
  // React drops what's set while drawing if that state has another change waiting, such as from scrolling.
  const [{wasMarked, marks}, setMarks] = useState({wasMarked: isMarked, marks: 0})
  if (isMarked !== wasMarked) setMarks({wasMarked: isMarked, marks: isMarked ? marks + 1 : marks})
  const withMark = useCallback((now: typeof opening): typeof opening =>
    (now.marks === marks ? now : {...now, marks, searching: true, isCurrent: false, sure: false, marked: true, view: jumping ? 'theirs' : 'there'}), [marks, jumping])
  const {showing, searching, unreadFrom, isCurrent, sure, line, marked, absence, view, arrivals} = withMark(opening)
  useLayoutEffect(() => { if (opening.marks !== marks) setOpening(withMark) }, [opening.marks, marks, withMark])
  /** Whether it was settled where the conversation opens when somebody was here last. Before that nobody was away: right after achat
   *  has started, or while a thread is behind, the view may still go on from the line it has. */
  const hadOpened = useRef(false)
  /** The same, but it stays so. From then on, whoever is at the line is reading there. */
  const hasOpened = useRef(false)
  useEffect(() => {
    if (isAway) return
    hadOpened.current = showing && !searching && !behind && !isBehind
    hasOpened.current ||= hadOpened.current
  }, [isAway, showing, searching, behind, isBehind])
  // What they did before they left doesn't keep the view where it is any more. Not each time that something else changes meanwhile.
  useEffect(() => {
    if (!isAway) return
    const {jumping} = latest.current
    setOpening(now => (!hadOpened.current && !now.absence ? now : {...now, absence: now.absence ?? {}, view: now.view === 'theirs' && !jumping ? 'there' : now.view}))
  }, [isAway, isUnattended])
  useEffect(() => {
    if (!isAway || behind) return
    setMissed(null)
    setBehind(true)
  }, [isAway, behind])
  useEffect(() => {
    // Asked anew: what's drawn can still be from before the gap that was just closed, and that one is no reason to begin again.
    if (behind ? missed !== null || isUnattended : !isBehind || !chat.history.isBehind(roomId)) return
    const more = chat.reading.missed(roomId)
    if (!more && isAway) return // it's just over, and the next change says so here
    if (!behind) {
      if (!more) return
      before.current = undefined // here only the chat knows what was missing
      setBehind(true)
      // As after being away, what they did before doesn't keep the view where it is.
      if (!latest.current.jumping && !isSending(chat.messages(roomId))) setOpening(now => (now.view === 'theirs' ? {...now, view: 'there'} : now))
    }
    const hasCome = !before.current || newestIn(chat.messages(roomId)) !== newestIn(before.current.messages)
    // By then it can be known that some are missing in between, as in a thread. The first of those that are here isn't the first they missed.
    setMissed(more ?? new Promise(resolve => setTimeout(resolve, wasUnattended.current && !hasCome ? WAKE_MS : 0)).then(() => chat.reading.missed(roomId) ?? false))
  }, [chat, roomId, isBehind, behind, isAway, isUnattended, missed])
  /** Another one whenever it has begun anew, because what was found before no longer holds. */
  const search = `${marks} ${arrivals}`

  useEffect(() => {
    let stale = false
    missed?.catch(async () => {
      // A thread that didn't open is still behind, and somebody can still be away, so what follows would ask again at once.
      if (latest.current.isAway || chat.history.isBehind(roomId)) await new Promise(resolve => setTimeout(resolve, ASK_AGAIN_MS))
      return true
    }).then(arrived => {
      if (stale) return
      setBehind(false)
      const messages = chat.messages(roomId)
      // They can have been quicker than the news that this is all.
      const isVouched = vouchedFor.current !== null && areAllIn(vouchedFor.current, messages)
      // It can have been opened while nobody was there. Then nobody knows what it was before.
      const were = before.current
      const hasMore = arrived || (were === undefined ? wasUnattended.current : newestIn(were.messages) !== newestIn(messages))
      before.current = {messages, isWhole: !chat.history.hasOlder(roomId)}
      wasUnattended.current = latest.current.isUnattended
      // What was seen before says nothing about messages that came only then. Without any, what was found stands:
      // another search would begin after what has just been read.
      setOpening(now => (!hasMore ? {...now, searching: now.searching || !now.isCurrent} : {...now, absence: now.absence && {before: were, ...now.absence}, searching: true, isCurrent: false, sure: now.sure && isVouched, arrivals: now.arrivals + 1}))
    })
    return () => { stale = true }
  }, [chat, roomId, missed, change])

  useEffect(() => {
    if (!searching) return
    let stale = false
    chat.reading.firstUnread(roomId).then(id => {
      if (stale) return
      const messages = chat.messages(roomId)
      // Nothing comes or goes between the messages that somebody is reading.
      const staysInSight = !atBottom.current && !isStopped() && isLineInSight(scroller.current!)
      const lineFor = ({absence, line}: Opening) => {
        if (absence && staysInSight) return line
        // Something further up can still be unread, such as a mention that was jumped past, or what nobody had said was read yet.
        return (id !== null && absence?.before && firstAfter(messages, absence.before, id)) || id
      }
      if (id === null) setOpening(now => ({...now, showing: true, searching: false, unreadFrom: null, line: lineFor(now), isCurrent: true, sure: true}))
      else {
        const [atLine, isReading] = [isAtLine(scroller.current!, isSentTo), hasOpened.current]
        const mayGoOn = ({unreadFrom, absence}: Opening) => atLine && unreadFrom !== id && !absence && (!isReading || isAbove(messages, id, unreadFrom))
        setOpening(now => ({...now, searching: false, unreadFrom: id, line: lineFor(now), isCurrent: true,
          view: now.view === 'theirs' ? 'theirs' : mayGoOn(now) ? 'onward' : 'ahead'}))
      }
    }, () => !stale && change({showing: true, searching: behind})) // it can work once there's a connection
    return () => { stale = true }
    // Also again if it isn't done when the news has come: it began with what had been read before.
  }, [chat, roomId, scroller, atBottom, isStopped, isSentTo, searching, search, behind, change])
  useEffect(() => {
    if (showing) return
    const timer = setTimeout(() => change({showing: true}), PATIENCE_MS)
    return () => clearTimeout(timer)
  }, [showing, change])

  const isHeldUp = useChatData(c => c.history.isHeldUp(roomId), [roomId])
  useEffect(() => { if (searching && isHeldUp) change({showing: true}) }, [searching, isHeldUp, change])

  const [forJump, setForJump] = useState(jumping)
  useEffect(() => {
    if (!forJump || jumping) return
    setForJump(false)
    if (failed) change(SEARCHING)
  }, [forJump, jumping, failed, change])

  const isOnItsWay = view === 'ahead' || view === 'onward'
  const mayGo = view !== 'theirs' // also once it's there: it can fall behind later
  useTouched(showing && mayGo, useCallback(() => change({view: 'theirs'}), [change]))

  useLayoutEffect(() => {
    // After being away, there can be unread ones above the line.
    const isAllReadAbove = line === unreadFrom
    const row = unreadFrom && view !== 'there' && scroller.current!.querySelector<HTMLElement>('.unread-line')
    if (!row || !isAllDrawn || goingBack) return // or what's drawn after a tap would be followed to the end
    if (view === 'onward' || (view === 'ahead' && (atBottom.current || isStopped() || !showing))) {
      goTo(row, 'top')
      return arrive(isAllReadAbove ? {showing: true, sure: true} : {showing: true})
    }
    if (view === 'ahead') arrive() // at the line already, or moved without a touch, as by a screen reader
    // Not while it searches again: what was missing can be above the line it had.
    if (!sure && !searching && isAllReadAbove && isInView(row, scroller.current!)) change({sure: true})
  }, [scroller, unreadFrom, line, sure, searching, view, showing, messages, goTo, atBottom, isStopped, isAllDrawn, goingBack, arrive, change])
  useEffect(() => {
    if (!unreadFrom || !isOnItsWay || goingBack) return
    return afterTaps(() => LANDING_MS, () => arrive({showing: true})) // It was deleted just then.
  }, [unreadFrom, view, isOnItsWay, goingBack, arrive])

  const isOver = !isAway && !behind && !isBehind && isCurrent && !isOnItsWay
  // The only place where it ends. Before that, more can come: the line would go above that part, or above what they're reading.
  useEffect(() => { if (isOver && absence) change({absence: null}) }, [isOver, absence, change])

  const isSettled = isAllDrawn && !goingBack && !isAway && !behind && !searching && !isOnItsWay
  useLayoutEffect(() => {
    if (!isSettled || !isStopped()) return
    if (isCurrent && unreadFrom === null && view !== 'theirs') goToBottom() // read on another device, or nothing came
    else goOn()
  }, [isSettled, isCurrent, unreadFrom, view, isStopped, goToBottom, goOn])

  /** The press that says that somebody is back mustn't have it come under the finger. */
  const drawnLine = useStill(line)
  return {
    /** Opened for a jump that still looks. Nobody has seen yet what's unread there. */
    isForJump: forJump && jumping,
    /** Whether what's on the screen counts as seen. Also without a connection, when nothing can be told. While more is to come, only for
     *  somebody who has done something: otherwise the view may just be passing. */
    counts: sure && !marked && (absence !== null || (behind ? view === 'theirs' : !isBehind)),
    showing, unreadFrom, line: drawnLine, isCurrent, search, marks, ahead: view === 'ahead', sure: sure && !marked && !behind && !isBehind && !isAway,
    /** Who was at the end before they were away can still go to the first message they missed. Says whether that's so. */
    doubt: useCallback((): boolean => {
      const goesOn = latest.current.wasAway && isStopped()
      setOpening(now => ({...now, ...(goesOn ? {showing: true} : {...DONE, absence: now.absence}), sure: false}))
      return goesOn
    }, [isStopped]),
    vouch,
    /** `isTheirDoing`: whether the person has just done it themselves. Says whether they’re done with all that’s there. */
    clear: useCallback((isTheirDoing: boolean) => {
      // One that waited can go out by itself, above all that they missed.
      const {isAway, wasAway, showing: hasShown} = latest.current
      const isDone = isTheirDoing && hasShown && !isAway && !wasAway && !wasUnattended.current
      if (isDone) vouch()
      setOpening(now => ({...now, ...DONE, absence: now.absence}))
      return isDone
    }, [vouch]),
  }
}

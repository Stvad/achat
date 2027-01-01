import {useCallback, useEffect, useLayoutEffect, useRef, useState, type Dispatch, type SetStateAction} from 'react'
import type {Message} from '@/chat/api'
import {useChat, useChatData} from './context'
import {LANDING_MS, PATIENCE_MS, useTouched} from './opening'
import {rowOf, type Place, type Scroller, type useSteadyScroll} from './steadyScroll'
import {afterTaps} from './still'
import {useTryAgain} from './tryAgain'

/** For how long the newest messages may be shown before going back would take somebody away from them. */
export const LATE_MS = 10_000

/**
 * Goes back to where someone was reading after the list started over with the newest messages, as it
 * does when too much was missed while offline. After a while, or once the server refuses, it shows
 * those instead, and still goes back when the place is found soon, unless the person has done anything by then. When it
 * can't be loaded, it does the same and looks again: it may be only the connection.
 * Returns what says that they have, where no touch does. `late` is what was lost, while the newest messages are shown instead.
 *
 * What was missed can be drawn at the same moment as the place, and then the view has just gone there (`useOpening`).
 * `lost` says so only with the next drawing, so before anything moves, `isLost` is asked.
 */
export const useKeepPlace = (roomId: string, scroller: Scroller, messages: readonly Message[],
  {lost, isLost, isStopped, atBottom, goTo, goToBottom, goOn}: Pick<ReturnType<typeof useSteadyScroll>, 'lost' | 'isLost' | 'isStopped' | 'atBottom' | 'goTo' | 'goToBottom' | 'goOn'>,
  {late, setLate, drawBackTo, doubt, jumping}: {late: Place | null; setLate: Dispatch<SetStateAction<Place | null>>; drawBackTo: (id: string) => void; doubt: () => void; jumping: boolean}) => {
  const chat = useChat()
  const [found, setFound] = useState<{place: Place; id: string | null} | null>(null)
  const place = late ?? lost
  const id = found?.place === place ? found.id : undefined
  const isMissing = id === null
  const forget = useCallback(() => setLate(null), [setLate])
  /** Whether somebody has done something since it was lost. */
  const touched = useRef(false)
  const lostAt = useRef(0)
  useEffect(() => { [touched.current, lostAt.current] = [false, Date.now()] }, [lost])
  const stay = useCallback(() => {
    touched.current = true
    forget()
  }, [forget])

  useEffect(() => {
    if (!place || isMissing) return
    let stale = false
    chat.history.loadBackTo(roomId, place.eventId).then(id => {
      if (stale) return
      drawBackTo(id)
      setFound({place, id})
    }, () => !stale && setFound({place, id: null}))
    return () => { stale = true }
  }, [chat, roomId, place, drawBackTo, isMissing])
  useTryAgain(isMissing, useCallback(() => setFound(null), []))

  const isHeldUp = useChatData(c => c.history.isHeldUp(roomId), [roomId])
  useEffect(() => {
    if (!lost || late) return
    const showNewest = () => {
      if (!isLost()) return
      setLate(touched.current || isStopped() ? null : lost) // who was at the end goes on to what they missed (`useOpening`)
      doubt()
      goToBottom()
    }
    if (isMissing || isHeldUp) return showNewest()
    const left = () => Math.max(0, lostAt.current + PATIENCE_MS - Date.now())
    // One that's found in time still has to be drawn.
    if (id) return afterTaps(() => Math.max(left(), LANDING_MS), showNewest)
    const timer = setTimeout(showNewest, left())
    return () => clearTimeout(timer)
  }, [lost, late, isLost, isStopped, id, isMissing, isHeldUp, doubt, goToBottom, setLate])

  useEffect(() => {
    if (!late) return
    const timer = setTimeout(forget, LATE_MS)
    return () => clearTimeout(timer)
  }, [late, forget])
  useTouched(place !== null, stay)
  // Also a jump that began before.
  useEffect(() => { if (late && jumping) setLate(now => (now === late ? null : now)) }, [late, jumping, setLate])
  // The list has started over once more. What's lost then can be the newest messages, where nobody has gone by themselves.
  useLayoutEffect(() => {
    if (!late || !lost) return
    if (isStopped()) goToBottom()
    else forget()
  }, [late, lost, isStopped, goToBottom, forget])

  useLayoutEffect(() => {
    const row = place && id && rowOf(scroller, id)
    if (!row) return
    if (lost ? isLost() : atBottom.current || isStopped()) { // otherwise moved without a touch, as by a screen reader
      if (!lost) goOn() // or they'd count as having been at the end, if the connection went meanwhile
      goTo(row, place.top)
    }
    forget()
  }, [scroller, lost, isLost, isStopped, place, id, messages, atBottom, goTo, goOn, forget])
  return stay
}

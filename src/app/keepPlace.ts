import {useCallback, useEffect, useLayoutEffect, useState, type RefObject} from 'react'
import type {Message} from '@/chat/api'
import {useChat, useChatData} from './context'
import {PATIENCE_MS, useTouched} from './opening'
import type {Place, useSteadyScroll} from './steadyScroll'

export type Scroller = RefObject<HTMLElement | null>

export const rowOf = (scroller: Scroller, id: string) => scroller.current!.querySelector<HTMLElement>(`[data-id="${CSS.escape(id)}"]`)

/**
 * Goes back to where someone was reading after the list started over with the newest messages, as it
 * does when too much was missed while offline. After a while, or once the server refuses, it shows
 * those instead, and still goes back when the place is found, unless the person has done anything by then.
 */
export const useKeepPlace = (roomId: string, scroller: Scroller, messages: readonly Message[],
  {lost, goTo, letGo}: Pick<ReturnType<typeof useSteadyScroll>, 'lost' | 'goTo' | 'letGo'>,
  {drawBackTo, doubt, jumping}: {drawBackTo: (id: string) => void; doubt: () => void; jumping: boolean}) => {
  const chat = useChat()
  /** What was lost, once something else is shown. */
  const [late, setLate] = useState<Place | null>(null)
  const [found, setFound] = useState<{place: Place; id: string} | null>(null)
  const place = lost ?? late
  const showWithout = useCallback(() => {
    setLate(lost)
    doubt()
    letGo()
  }, [lost, doubt, letGo])
  const forget = useCallback(() => setLate(null), [])

  useEffect(() => {
    if (!place) return
    let stale = false
    chat.history.loadBackTo(roomId, place.eventId).then(id => {
      if (stale) return
      drawBackTo(id)
      setFound({place, id})
    }, () => {
      if (stale) return
      forget()
      doubt()
      letGo()
    })
    return () => { stale = true }
  }, [chat, roomId, place, drawBackTo, doubt, letGo, forget])

  const isHeldUp = useChatData(c => c.history.isHeldUp(roomId), [roomId])
  useEffect(() => {
    if (!lost) return
    if (isHeldUp) return showWithout()
    const timer = setTimeout(showWithout, PATIENCE_MS)
    return () => clearTimeout(timer)
  }, [lost, isHeldUp, showWithout])
  useTouched(late !== null, forget)
  useEffect(() => { if (jumping) forget() }, [jumping, forget])

  useLayoutEffect(() => {
    const row = place && found?.place === place && rowOf(scroller, found.id)
    if (!row) return
    goTo(row, place.top)
    forget()
  }, [scroller, place, found, messages, goTo, forget])
}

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
  {lost, atBottom, goTo, goToBottom}: Pick<ReturnType<typeof useSteadyScroll>, 'lost' | 'atBottom' | 'goTo' | 'goToBottom'>,
  {drawBackTo, doubt, jumping}: {drawBackTo: (id: string) => void; doubt: () => void; jumping: boolean}) => {
  const chat = useChat()
  /** What was lost, while the newest messages are shown instead. */
  const [late, setLate] = useState<Place | null>(null)
  const [found, setFound] = useState<{place: Place; id: string | null} | null>(null)
  const place = lost ?? late
  const id = place && found?.place === place ? found.id : undefined
  const isGone = id === null
  const forget = useCallback(() => setLate(null), [])

  useEffect(() => {
    if (!place) return
    let stale = false
    chat.history.loadBackTo(roomId, place.eventId).then(id => {
      if (stale) return
      drawBackTo(id)
      setFound({place, id})
    }, () => !stale && setFound({place, id: null}))
    return () => { stale = true }
  }, [chat, roomId, place, drawBackTo])

  const isHeldUp = useChatData(c => c.history.isHeldUp(roomId), [roomId])
  useEffect(() => {
    if (!lost) return
    const showNewest = () => {
      setLate(isGone ? null : lost)
      doubt()
      goToBottom()
    }
    if (isGone || isHeldUp) return showNewest()
    const timer = setTimeout(showNewest, PATIENCE_MS)
    return () => clearTimeout(timer)
  }, [lost, isGone, isHeldUp, doubt, goToBottom])

  useTouched(late !== null, forget)
  // Also a jump that began before.
  useEffect(() => { if (late && (lost || jumping || isGone)) setLate(now => (now === late ? null : now)) }, [late, lost, jumping, isGone])

  useLayoutEffect(() => {
    const row = place && id && rowOf(scroller, id)
    if (!row) return
    if (lost || atBottom.current) goTo(row, place.top) // otherwise moved without a touch, as by a screen reader
    forget()
  }, [scroller, lost, place, id, messages, atBottom, goTo, forget])
}

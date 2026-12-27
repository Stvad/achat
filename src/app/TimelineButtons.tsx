import {useEffect, useMemo, useRef, useState, useSyncExternalStore, type MouseEvent} from 'react'
import type {Message} from '@/chat/api'
import {useChat, useChatData, useFacet} from './context'
import {timelineButtonsFacet, type TimelineNow, type TimelineWays} from './extensionPoints'
import {hasJustLeft} from './leave'
import {unseenIn} from './seen'
import {SECOND_TAP_MS} from './settled'
import type {SeenTracker} from './useSeen'

const MOST = 99
const FAILURE_MS = 5000

/** Over the end of a conversation. Apart from it, because what somebody has seen changes while they scroll. */
export const TimelineButtons = ({roomId, messages, seen, away, canGoBack, ways}: {
  roomId: string
  messages: readonly Message[]
  seen: SeenTracker
  ways: TimelineWays
} & Pick<TimelineNow, 'away' | 'canGoBack'>) => {
  const chat = useChat()
  useChatData(c => c.version(), []) // a button can go by anything
  const now = useSyncExternalStore(seen.subscribe, seen.get)
  const unseen = useMemo(() => unseenIn(messages, now), [messages, now])
  const points = useFacet(timelineButtonsFacet)
  const at: TimelineNow = {chat, roomId, away, canGoBack, ...unseen}
  const buttons = points.flatMap(({id, show, run}) => {
    const shown = show(at)
    return shown ? [{...shown, id, run}] : []
  })
  /** At the end of the conversation, one that's always there would lie over the newest message. */
  const stays = points.some(({show}) => show({...at, away: false, canGoBack: false}) !== null)

  const [failure, setFailure] = useState('')
  useEffect(() => {
    if (!failure) return
    const timer = setTimeout(() => setFailure(''), FAILURE_MS)
    return () => clearTimeout(timer)
  }, [failure])
  /** The press before, and what else there was to press then. */
  const last = useRef<{at: number; id: string; beside: readonly string[]} | null>(null)
  /** The second half of a double tap must not lead further, nor press what has moved to where the first was. `useSettled` would also
   *  drop a tap right after somebody scrolled up, when the button has just come. */
  const isSecondTap = (id: string, timeStamp: number) => {
    if (hasJustLeft(timeStamp)) return true // of one in the list before, which is gone
    const before = last.current
    if (!before || timeStamp - before.at >= SECOND_TAP_MS) return false
    const place = before.beside.indexOf(id)
    // They stand on the right, so one moves when another to the right of it goes. One that has just come can be where the first was.
    const hasMoved = place < 0 || !before.beside.slice(place + 1).every(other => buttons.some(button => button.id === other))
    return id === before.id || hasMoved
  }
  const press = ({id, run}: typeof buttons[number]) => ({timeStamp}: MouseEvent) => {
    if (isSecondTap(id, timeStamp)) return
    last.current = {at: timeStamp, id, beside: buttons.map(button => button.id)}
    void (async () => run({...at, ...ways}))().catch(error => setFailure((error as Error).message))
  }
  return (
    <>
      {buttons.length > 0 && (
        <div className="timeline-buttons" data-stays={stays || undefined}>
          {buttons.map(button => {
            const {id, text, label, count = 0, hasDot} = button
            return <button key={id} aria-label={label} onClick={press(button)}><span>{text}</span>{count > 0 && <span className="badge" aria-hidden>{count > MOST ? `${MOST}+` : Math.floor(count)}</span>}{!count && hasDot && <span className="badge dot quiet-news" aria-hidden />}</button>
          })}
        </div>
      )}
      {failure && <p className="toast" role="status">{failure}</p>}
    </>
  )
}

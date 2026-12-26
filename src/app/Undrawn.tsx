import {memo, useEffect, useRef} from 'react'
import type {Message} from '@/chat/api'
import {useJump} from './context'

/** React knows `hidden` only as true or false. */
const untilFound = (el: HTMLElement | null) => el?.setAttribute('hidden', 'until-found')

/** The text of messages that are loaded but not drawn, so that the browser's own search finds it. Nobody sees or
 *  hears it. Goes to the message that was found. */
export const Undrawn = memo(({messages}: {messages: readonly Message[]}) => {
  const all = useRef<HTMLLIElement>(null)
  const jump = useJump()
  const roomId = messages[0]?.roomId
  useEffect(() => {
    const el = all.current
    if (!el || !roomId) return
    const go = ({target}: Event) => {
      const {undrawn} = (target as HTMLElement).dataset
      if (undrawn) void jump(roomId, undrawn)
    }
    el.addEventListener('beforematch', go)
    return () => el.removeEventListener('beforematch', go)
  }, [jump, roomId])
  // Inside one row, or the space between rows would add up.
  return roomId && (
    <li ref={all} role="presentation">
      {messages.map(({id, eventId, senderName, body}) => <div key={id} ref={untilFound} hidden data-undrawn={eventId}>{senderName} {body}</div>)}
    </li>
  )
})

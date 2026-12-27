import {memo, useEffect, useRef} from 'react'
import {flushSync} from 'react-dom'
import type {Message} from '@/chat/api'
import {startsGroup} from './MessageList'

/** React knows `hidden` only as true or false. */
const untilFound = (el: HTMLElement | null) => el?.setAttribute('hidden', 'until-found')

/** Their body is a file's name, or the engine's word for something, and doesn't show. */
const WITHOUT_BODY = ['m.image', 'm.video', 'm.audio', 'm.sticker', 'gallery', 'unsupported']
const NOT_SHOWN = '[data-mx-spoiler], mx-reply, script, style, template, textarea, title, noscript, iframe, object, svg, math'

/** Something in it shows only once somebody taps it. */
export const hasSpoiler = ({content: {html}}: Message): boolean => typeof html === 'string' && html.includes('data-mx-spoiler')
/** The words that show where it's drawn. Not what's behind a spoiler. */
export const wordsOf = ({kind, body, caption, content: {html}}: Message): string => {
  const own = caption !== null && !WITHOUT_BODY.includes(kind) ? `${body} ` : ''
  if (typeof html !== 'string') return own + (caption ?? (WITHOUT_BODY.includes(kind) ? '' : body))
  const words = new DOMParser().parseFromString(html, 'text/html').body
  words.querySelectorAll(NOT_SHOWN).forEach(each => each.remove())
  return own + (words.textContent ?? '')
}

const Words = memo(({message, named}: {message: Message; named: boolean}) =>
  <div ref={untilFound} hidden data-undrawn={message.eventId}>{named && `${message.senderName} `}{wordsOf(message)}</div>)

/** The words of messages that are loaded but not drawn, so that the browser's own search finds them. Nobody sees or
 *  hears them. `onFound` has to draw the message, and gets the server's id. */
export const Undrawn = memo(({messages, onFound}: {messages: readonly Message[]; onFound: (eventId: string) => void}) => {
  const all = useRef<HTMLLIElement>(null)
  const isEmpty = messages.length === 0
  useEffect(() => {
    const el = all.current
    if (!el) return
    const show = ({target}: Event) => {
      const found = target as HTMLElement
      const {undrawn} = found.dataset
      if (!undrawn) return
      // Right after this the browser takes `hidden` away, and only the message itself may be seen, with its warnings.
      found.style.display = 'none'
      flushSync(() => onFound(undrawn))
    }
    el.addEventListener('beforematch', show)
    return () => el.removeEventListener('beforematch', show)
  }, [isEmpty, onFound])
  // Inside one row, or the space between rows would add up.
  return !isEmpty && (
    <li ref={all} role="presentation">
      {messages.map((message, i) => <Words key={message.id} message={message} named={!message.mine && startsGroup(messages[i - 1], message)} />)}
    </li>
  )
})

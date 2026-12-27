import {memo, useState, type CSSProperties} from 'react'
import type {Happening, Message} from '@/chat/api'
import {doesApply, isInMenu, runAction, useActions, useMeans} from './actions'
import {Boundary, Contributions} from './Boundary'
import {useChat, useChatData, useFacet} from './context'
import {formatTime} from './dates'
import {happeningWordsFacet, messageExtrasFacet, messageMenuTopFacet, messageRenderersFacet, judge, pickRenderer, type MessageExtra} from './extensionPoints'
import {useHold, useSwipe} from './gestures'
import {dayOf, Happened, weave} from './Happened'
import {MessageMenu} from './MessageMenu'
import {TrustNote} from './TrustNote'
import {Day} from './When'

const Extras = ({message, place}: {message: Message; place: MessageExtra['place']}) =>
  <Contributions items={useFacet(messageExtrasFacet).filter(extra => extra.place === place)} props={{message}} />

const STATUS: Partial<Record<Message['status'], string>> = {sending: 'Sending…', waiting: 'Not sent yet. Trying again…'}
const whenOf = ({status, edited, isChanging, sentAt}: Message) => `${edited ? 'edited · ' : ''}${STATUS[isChanging ? 'sending' : status] ?? formatTime(sentAt)}`

const MessageRow = memo(({message, startsGroup, isNamed}: {message: Message; startsGroup: boolean; isNamed: boolean}) => {
  const chat = useChat()
  const renderer = pickRenderer(useFacet(messageRenderersFacet), message)
  const at = {message, chat}
  const meansNow = useMeans(message.roomId)
  const actions = useActions('message').filter(action => doesApply(action, at))
  const tops = useFacet(messageMenuTopFacet).filter(top => judge(() => top.applies?.(message, chat) ?? true))
  const hasMenu = actions.some(isInMenu) || tops.length > 0
  const [menu, setMenu] = useState(false)
  const hold = useHold(hasMenu ? () => setMenu(true) : null)
  const swiped = actions.findLast(action => action.swipeIcon)
  const swipe = useSwipe(swiped ? () => void runAction(swiped, {...at, ...meansNow()}) : null)
  return (
    <li className={`message${message.mine ? ' mine' : ''}${startsGroup ? ' starts' : ''}`} data-id={message.id} data-sender={message.mine ? 'You' : message.senderName} data-event={message.eventId ?? undefined} data-status={message.status} data-trust={message.trustIssue?.level} data-swipe-icon={swiped?.swipeIcon} {...swipe}>
      {startsGroup && !message.mine && <span className={isNamed ? 'sender' : 'sender unseen'}>{message.senderName}</span>}
      <div className="bubble" data-menu={hasMenu || undefined} style={{'--when': JSON.stringify(whenOf(message))} as CSSProperties} {...hold}>
        <Extras message={message} place="top" />
        <Boundary key={renderer?.id} fallback={<p className="text">{message.body}</p>}>
          {renderer ? <renderer.Component message={message} /> : <p className="text">{message.body}</p>}
        </Boundary>
        <Extras message={message} place="bottom" />
        {message.trustIssue && <TrustNote issue={message.trustIssue} />}
        <span className="meta">
          {message.status === 'failed'
            ? <button className="not-sent" onClick={() => setMenu(true)}><b>Not sent</b>{message.notSentBecause && `: ${message.notSentBecause}`} ›</button>
            : whenOf(message)}
        </span>
        {hasMenu && <button className="more" aria-label="Message options" onClick={() => setMenu(true)}>⋯</button>}
      </div>
      {menu && <MessageMenu message={message} tops={tops} onClose={() => setMenu(false)} />}
      <Extras message={message} place="below" />
    </li>
  )
})

const GROUP_GAP_MS = 5 * 60_000

/** Whether it says who it's from. */
export const startsGroup = (previous: Message | undefined, message: Message) =>
  !previous || dayOf(previous.sentAt) !== dayOf(message.sentAt) || previous.senderId !== message.senderId || message.sentAt - previous.sentAt > GROUP_GAP_MS

const NOTHING: readonly Happening[] = []
/** Only the kinds that a line says something of. */
const useHappenings = (roomId: string) => {
  const said = new Set(useFacet(happeningWordsFacet).map(({kind}) => kind))
  const all = useChatData(chat => (said.size > 0 ? chat.happenings(roomId) : NOTHING), [roomId, said.size])
  return all.filter(({kind}) => said.has(kind))
}

/** Rows for messages and what happened between them, with a heading for each day, and a line above `unreadFrom`, the
 *  server's id of the first unread one. `rest` are those before them that aren't drawn. Goes inside a list. */
export const MessageList = ({roomId, messages, rest = [], unreadFrom = null}: {roomId: string; messages: readonly Message[]; rest?: readonly Message[]; unreadFrom?: string | null}) => {
  const person = useChatData(chat => chat.room(roomId)?.personId, [roomId])
  const happenings = useHappenings(roomId)
  const isOther = ({mine, senderId}: Message) => !mine && senderId !== person
  /** Not in a chat with one person, unless somebody else wrote there too: one can join, or be a bot. */
  const isNamed = messages.some(isOther) || rest.some(isOther)
  // Flat, so each row keeps its own key: nested arrays are keyed by position, and older
  // messages arriving would rebuild every row.
  return weave(messages, rest.at(-1), happenings).flatMap(({at, message, happened}, i, rows) => {
    const previous = rows.at(i - 1)
    const newDay = i === 0 || dayOf(previous!.at) !== dayOf(at)
    const {id} = message ?? happened[0]
    const unread = !!message && unreadFrom !== null && message.eventId === unreadFrom
    return [
      newDay && <li key={`day-${id}`} className="day"><Day at={at} /></li>,
      unread && <li key="unread" className="unread-line">New messages</li>,
      message ? <MessageRow key={id} message={message} isNamed={isNamed}
        startsGroup={unread || startsGroup(i === 0 ? rest.at(-1) : previous!.message, message)} /> : <Happened key={id} happened={happened} />,
    ]
  })
}

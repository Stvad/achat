import {memo, useMemo, type CSSProperties, type PointerEvent} from 'react'
import type {Message} from '@/chat/api'
import {calledBy} from '@/chat/words'
import {doesApply, isInMenu, runAction, useAction, useActions, usePlaceOf} from './actions'
import {Boundary, Contributions} from './Boundary'
import {useChat, useChatData, useFacet, useSheets} from './context'
import {dayOf, formatTime} from './dates'
import {bubbleWidth, messageExtrasFacet, messageGroupsFacet, messageMarksFacet, messageMenuTopFacet, messageRenderersFacet, judge, pickRenderer, type Mark, type MessageExtra, type MessageMark} from './extensionPoints'
import {ActionIcon} from './ActionIcon'
import {useDoubleTap, useHold, usePointedAt, useSwipe} from './gestures'
import {Happened, useHappenings, weave} from './Happened'
import {MarkSign} from './MarkSign'
import {MessageBar} from './MessageBar'
import {MessageMenu} from './MessageMenu'
import {personHref, useRoute} from './route'
import {useOpened} from './Sheet'
import {TrustNote} from './TrustNote'
import {Day} from './When'

const Extras = ({message, place}: {message: Message; place: MessageExtra['place']}) =>
  <Contributions items={useFacet(messageExtrasFacet).filter(extra => extra.place === place)} props={{message}} />

/** Leads to the page about that person, over the thread that's open, if any. */
const Sender = ({roomId, senderId, senderName}: Pick<Message, 'roomId' | 'senderId' | 'senderName'>) =>
  <a className="sender" tabIndex={-1} href={personHref(roomId, senderId, useRoute().threadId)}>{senderName}</a>

const STATUS: Partial<Record<Message['status'], string>> = {sending: 'Sending…', waiting: 'Not sent yet. Trying again…'}
const whenOf = ({status, edited, isChanging, sentAt}: Message) => `${edited ? 'edited · ' : ''}${STATUS[isChanging ? 'sending' : status] ?? formatTime(sentAt)}`

/** The rest around a message has things of its own to show and to tap, which the bar would lie over: the name, a face, reactions. */
const isAtMessage = ({currentTarget: row, target}: PointerEvent) => target === row || row.querySelector('.bubble')!.contains(target as Node)

/** After the time. Each says what it means, and some lead to more. */
const Marks = ({message, marks}: {message: Message; marks: readonly (Mark & Pick<MessageMark, 'id' | 'action'>)[]}) => marks.map(({id, action, ...mark}) =>
  action === undefined ? <MarkSign key={id} mark={mark} /> : <MarkButton key={id} message={message} mark={mark} action={action} />)
const MarkButton = ({message, mark, action}: {message: Message; mark: Mark; action: string}) => {
  const run = useAction('message', action, usePlaceOf(message))
  const sign = <MarkSign mark={mark} />
  return run ? <button className="mark-button" data-hold onClick={() => void run()}>{sign}</button> : sign
}

const MessageRow = memo(({message, startsGroup, isNamed, hasBeside}: {message: Message; startsGroup: boolean; isNamed: boolean; hasBeside: boolean}) => {
  const chat = useChat()
  const renderer = pickRenderer(useFacet(messageRenderersFacet), message)
  const width = bubbleWidth(renderer, message)
  const {at, start} = usePlaceOf(message)
  const all = useActions('message')
  const actions = all.filter(action => doesApply(action, at))
  const tops = useFacet(messageMenuTopFacet).filter(top => judge(() => top.applies?.(message, chat) ?? true))
  const hasMenu = actions.some(isInMenu) || tops.length > 0
  const menu = useOpened<true>()
  const marks = useFacet(messageMarksFacet).flatMap(({id, action, mark}) => {
    const shown = mark(message)
    return shown ? [{...shown, id, action}] : []
  })
  const [isPointedAt, pointed] = usePointedAt(isAtMessage)
  const sheets = useSheets()
  const hold = useHold(hasMenu ? () => menu.open(true) : null)
  const press = useDoubleTap(() => {
    const tapped = all.findLast(action => action.byDoubleTap && doesApply(action, at)) // asked only now, because it can depend on a setting
    if (!tapped) return
    navigator.vibrate?.(10)
    runAction(tapped, start()).catch(sheets.failed)
  }, hold)
  const swiped = actions.findLast(action => action.swipeIcon)
  const swipe = useSwipe(swiped ? () => void runAction(swiped, start()) : null)
  return (
    <li className={`message${message.mine ? ' mine' : ''}${startsGroup ? ' starts' : ''}${hasBeside ? ' has-beside' : ''}`} data-id={message.id} data-sender={message.mine ? 'You' : message.senderName} data-event={message.eventId ?? undefined} data-status={message.status} data-trust={message.trustIssue?.level} {...swipe} {...pointed}>
      {startsGroup && !message.mine && (isNamed ? <Sender {...message} /> : <span className="sender unseen">{message.senderName}</span>)}
      {startsGroup && hasBeside && <div className="beside"><Extras message={message} place="beside" /></div>}
      <div className="bubble" data-menu={hasMenu || undefined} style={{'--when': JSON.stringify(whenOf(message)), '--marks': marks.length, '--bubble-width': width === null ? undefined : `${width}px`} as CSSProperties} {...press}>
        {swiped && <span className="swipe-icon" aria-hidden><ActionIcon icon={swiped.swipeIcon!} /></span>}
        <Extras message={message} place="top" />
        <Boundary key={renderer?.id} fallback={<p className="text">{calledBy(message)}</p>}>
          {renderer ? <renderer.Component message={message} /> : <p className="text">{calledBy(message)}</p>}
        </Boundary>
        <Extras message={message} place="bottom" />
        {message.trustIssue && <TrustNote issue={message.trustIssue} />}
        <span className="meta">
          {message.status === 'failed'
            ? <button className="not-sent" onClick={() => menu.open(true)}><b>Not sent</b>{message.notSentBecause && `: ${message.notSentBecause}`} ›</button>
            : <>{whenOf(message)}<Marks message={message} marks={marks} /></>}
        </span>
        {hasMenu && <MessageBar message={message} isOpen={isPointedAt}><button className="more" aria-label="Message options" onClick={() => menu.open(true)}>⋯</button></MessageBar>}
      </div>
      {menu.what && <MessageMenu key={menu.nth} message={message} tops={tops} onClose={menu.close} />}
      <Extras message={message} place="below" />
    </li>
  )
})

/** Then a message always begins a new group, and so says who it's from. For the rest there's `messageGroupsFacet`. */
export const isApart = (previous: Message | undefined, message: Message): boolean =>
  !previous || previous.senderId !== message.senderId || dayOf(previous.sentAt) !== dayOf(message.sentAt)

/** Whether a message begins a new group. Asked once for two messages as they are: with each new message, all are drawn. */
const useGroups = () => {
  const reasons = useFacet(messageGroupsFacet)
  return useMemo(() => {
    const known = new WeakMap<Message, {previous: Message; begins: boolean}>()
    return (previous: Message | undefined, message: Message): boolean => {
      if (!previous || isApart(previous, message)) return true
      const before = known.get(message)
      if (before?.previous === previous) return before.begins
      const begins = reasons.some(reason => reason.begins(previous, message))
      known.set(message, {previous, begins})
      return begins
    }
  }, [reasons])
}

/** Rows for messages and what happened between them, with a heading for each day, and a line above `unreadFrom`, the
 *  server's id of the first unread one. `rest` are those before them that aren't drawn. Goes inside a list. */
export const MessageList = ({roomId, messages, rest = [], unreadFrom = null}: {roomId: string; messages: readonly Message[]; rest?: readonly Message[]; unreadFrom?: string | null}) => {
  const startsGroup = useGroups()
  const person = useChatData(chat => chat.room(roomId)?.personId, [roomId])
  const happenings = useHappenings(roomId)
  const isOther = ({mine, senderId}: Message) => !mine && senderId !== person
  /** Not in a chat with one person, unless somebody else wrote there too: one can join, or be a bot. */
  const isNamed = messages.some(isOther) || rest.some(isOther)
  const one = (messages.find(({mine}) => !mine) ?? rest.find(({mine}) => !mine))?.senderId
  const isAnother = ({mine, senderId}: Message) => !mine && senderId !== one
  /** A chat with one person needn't be marked as one. Until it's known who is there, nothing moves aside for a face. */
  const others = useChatData(chat => (isNamed ? chat.identities.others(roomId)?.filter(({invited}) => !invited).length ?? 0 : 0), [roomId, isNamed])
  const isInGroup = isNamed && (others > 1 || messages.some(isAnother) || rest.some(isAnother))
  const hasBeside = useFacet(messageExtrasFacet).some(({place}) => place === 'beside') && isInGroup
  // Flat, so each row keeps its own key: nested arrays are keyed by position, and older
  // messages arriving would rebuild every row.
  return weave(messages, rest.at(-1), happenings).flatMap(({id, at, message, happened}, i, rows) => {
    const previous = rows[i - 1]
    const newDay = !previous || dayOf(previous.at) !== dayOf(at)
    const unread = !!message && unreadFrom !== null && message.eventId === unreadFrom
    return [
      newDay && <li key={`day-${id}`} className="day"><Day at={at} /></li>,
      unread && <li key="unread" className="unread-line">New messages</li>,
      message ? <MessageRow key={id} message={message} isNamed={isNamed} hasBeside={hasBeside && !message.mine}
        startsGroup={unread || startsGroup(previous ? previous.message : rest.at(-1), message)} /> : <Happened key={id} happened={happened} />,
    ]
  })
}

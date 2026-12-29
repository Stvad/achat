import {useEffect, useRef, useState} from 'react'
import {useChat} from '@/app/context'
import {backgroundFacet, messageBarFacet, messageExtrasFacet, messageMenuTopFacet, actionsFacet} from '@/app/extensionPoints'
import {useHold} from '@/app/gestures'
import {dropSecondTap} from '@/app/settled'
import {Sheet} from '@/app/Sheet'
import type {ChatApi, Message, Reaction} from '@/chat/api'
import {loadEarly} from '../loadEarly'
import {useKnownNames, useNames} from '../names'
import {REACT_ICON} from '../messageIcons'
import {useSeenOnScreen, useUnseen} from '../newReactions/seen'
import {asSent, pickToned, quickReactions, yours} from './quick'
import './reactions.css'

const NotLoaded = () => <p className="pad">The other emoji couldn’t be loaded. <button className="chip" onClick={() => location.reload()}>Reload achat</button></p>

// The list of all emoji is most of this feature's size, so it has a file of its own.
type Picker = typeof import('./EmojiPicker').default
let loaded: Picker | undefined
const loadPicker = async () => loaded ??= (await import('./EmojiPicker')).default

/** Not `lazy`: that shows its fallback the first time even if the file is there, and React then keeps it for 300 ms. */
const EmojiPicker: Picker = props => {
  const [Shown, setShown] = useState<Picker | undefined>(() => loaded)
  useEffect(() => {
    if (!Shown) loadPicker().then(picker => setShown(() => picker), () => setShown(() => NotLoaded))
  }, [Shown])
  return Shown ? <Shown {...props} /> : <p className="quiet pad" aria-busy>Loading…</p>
}

const warn = (error: unknown) => console.warn('The reaction wasn’t sent', error)
const pick = (chat: ChatApi, message: Message, key: string) => void pickToned(chat, message, key).catch(warn)
const toggle = (chat: ChatApi, message: Message, key: string) => void chat.reactions.toggle(message, key).catch(warn)

const WhoReacted = ({message}: {message: Message}) => {
  const names = useNames(message.roomId)
  return (
    <ul className="who-reacted">
      {message.reactions.map(({key, by}) => <li key={key}><span>{key}</span> {names(by)}</li>)}
    </ul>
  )
}

const GAP_PX = 4
/** Over everything, because the conversation cuts off what goes beyond its edge. */
const WhoTip = ({roomId, by, chip}: {roomId: string; by: readonly string[]; chip: DOMRect}) => {
  const names = useKnownNames(roomId)
  if (!names) return null
  // Towards the middle of the window, where there's room for many names.
  const [isLow, isRight] = [chip.top > innerHeight / 2, chip.left > innerWidth / 2]
  return (
    <span className="who-tip" role="tooltip" popover="manual" ref={tip => tip?.showPopover()}
      style={{...(isLow ? {bottom: innerHeight - chip.top + GAP_PX} : {top: chip.bottom + GAP_PX}), ...(isRight ? {right: innerWidth - chip.right} : {left: chip.left})}}>{names(by)}</span>
  )
}

const Chip = ({message, reaction: {key, count, mine, by}, isNew, onHold}: {message: Message; reaction: Reaction; isNew: boolean; onHold: () => void}) => {
  const chat = useChat()
  const hold = useHold(onHold)
  const [under, setUnder] = useState<DOMRect | null>(null)
  return (
    <>
      <button className={mine ? 'chip mine' : 'chip'} data-new={isNew || undefined} aria-pressed={mine} aria-label={`${key} ${count}${isNew ? ', new' : ''}`} onClick={() => (chat.reactions.canReact(message) ? toggle(chat, message, key) : onHold())} {...hold}
        // Not `onPointerEnter`: in Chromium, React doesn't tell of that if the mouse was over something that's gone, such as the reaction before this one.
        onPointerOver={({pointerType, currentTarget}) => { if (pointerType === 'mouse') setUnder(currentTarget.getBoundingClientRect()) }}
        onPointerLeave={() => setUnder(null)}>{key} {count}</button>
      {under && <WhoTip roomId={message.roomId} by={by} chip={under} />}
    </>
  )
}

const Chips = ({message}: {message: Message}) => {
  const [who, setWho] = useState(false)
  const chips = useRef<HTMLSpanElement>(null)
  const unseen = useUnseen(message)
  useSeenOnScreen(chips, message, unseen.length > 0)
  return (
    <span className="reactions" ref={chips}>
      {message.reactions.map(reaction => <Chip key={reaction.key} message={message} reaction={reaction} isNew={unseen.includes(reaction.key)} onHold={() => setWho(true)} />)}
      {who && <Sheet label="Who reacted" onClose={() => setWho(false)}>{() => <WhoReacted message={message} />}</Sheet>}
    </span>
  )
}
const Reactions = ({message}: {message: Message}) => message.reactions.length > 0 && <Chips message={message} />

const AllEmoji = ({message, chat, byKeyboard, close}: {message: Message; chat: ChatApi; byKeyboard?: boolean; close: () => void}) => (
  <EmojiPicker byKeyboard={byKeyboard} frequent={chat.reactions.frequent} onPick={key => {
    pick(chat, message, key)
    close()
  }} />
)

const QuickButtons = ({message, most, tabIndex, onPicked}: {message: Message; most?: number; tabIndex?: number; onPicked?: () => void}) => {
  const chat = useChat()
  // Not again while they're shown: a button must not change under the thumb.
  const [quick] = useState(() => quickReactions(chat.reactions.recent()).slice(0, most))
  const mine = yours(message)
  return quick.map(key => {
    const sent = asSent(mine, key)
    return (
      <button key={key} tabIndex={tabIndex} aria-pressed={sent !== undefined} aria-label={`React with ${key}`} onClick={() => {
        pick(chat, message, sent ?? key)
        onPicked?.()
      }}>{key}</button>
    )
  })
}

const QuickReactions = ({message, close}: {message: Message; close: () => void}) => {
  const chat = useChat()
  const [all, setAll] = useState(false)
  useEffect(() => void loadPicker().catch(() => {}), []) // for a menu opened right after the start, before `load-emoji`
  if (all) return <AllEmoji message={message} chat={chat} close={close} />
  return (
    <>
      <div className="quick-reactions">
        <QuickButtons message={message} onPicked={close} />
        <button aria-label="More emoji" onClick={event => {
          dropSecondTap(event) // or it would send the emoji that's there now
          setAll(true)
        }}>＋</button>
      </div>
      {message.reactions.length > 0 && <WhoReacted message={message} />}
    </>
  )
}

/** As many as somebody can hit without looking. The rest are one more click away. */
const IN_BAR = 3
const BarReactions = ({message}: {message: Message}) => useChat().reactions.canReact(message) && <QuickButtons message={message} most={IN_BAR} tabIndex={-1} />

export const reactionsFeature = [
  messageBarFacet.of({id: 'quick-reactions', Component: BarReactions}),
  actionsFacet.of({
    about: 'message', notIn: ['menu'], id: 'react', label: 'React', keys: 'r', inBar: REACT_ICON, before: 'reply', applies: ({message, chat}) => chat.reactions.canReact(message),
    run: ({message, chat, show}) => show({
      label: 'React',
      Component: ({close}) => <AllEmoji byKeyboard message={message} chat={chat} close={close} />,
    }),
  }),
  backgroundFacet.of({id: 'load-emoji', start: loadEarly(loadPicker)}),
  messageExtrasFacet.of({id: 'reactions', place: 'below', Component: Reactions}),
  messageMenuTopFacet.of({id: 'quick-reactions', applies: (message, chat) => chat.reactions.canReact(message), Component: QuickReactions}),
]

import {lazy, Suspense, useState} from 'react'
import {useChat} from '@/app/context'
import {backgroundFacet, messageExtrasFacet, messageMenuTopFacet} from '@/app/extensionPoints'
import {useHold} from '@/app/gestures'
import {Sheet} from '@/app/Sheet'
import type {ChatApi, Message, Reaction} from '@/chat/api'
import {useNames} from '../names'
import {bare, differInTone, quickReactions} from './quick'
import './reactions.css'

const NotLoaded = () => <p className="pad">The other emoji couldn’t be loaded. <button className="chip" onClick={() => location.reload()}>Reload achat</button></p>

// The list of all emoji is most of this feature's size, so it has a file of its own.
const loadPicker = () => import('./EmojiPicker')
const EmojiPicker = lazy(() => loadPicker().catch(() => ({default: NotLoaded})))
/** A deploy takes the files of the version before off the server, so an achat that is open has to have it by then. */
const LOAD_AFTER_MS = 5000
const loadEarly = () => {
  const timer = setTimeout(() => void loadPicker().catch(() => {}), LOAD_AFTER_MS)
  return () => clearTimeout(timer)
}

const warn = (error: unknown) => console.warn('The reaction wasn’t sent', error)
const toggle = (chat: ChatApi, message: Message, key: string) => void chat.reactions.toggle(message, key).catch(warn)

/** Yours in the form in which it was sent, or this one. Taking it back needs that. */
const asSent = ({reactions}: Message, key: string) => reactions.findLast(each => each.mine && bare(each.key) === bare(key))?.key ?? key
/** Picked from all emoji, in the tone that's chosen: yours in another one gives way to it. */
const pickToned = async ({reactions}: ChatApi, message: Message, key: string) => {
  const before = asSent(message, key)
  if (differInTone(before, key)) {
    await reactions.toggle(message, before)
    await reactions.toggle(message, key)
  } else await reactions.toggle(message, before)
}

const WhoReacted = ({message}: {message: Message}) => {
  const names = useNames(message.roomId)
  return (
    <ul className="who-reacted">
      {message.reactions.map(({key, by}) => <li key={key}><span>{key}</span> {names(by)}</li>)}
    </ul>
  )
}

const Chip = ({message, reaction: {key, count, mine}, onHold}: {message: Message; reaction: Reaction; onHold: () => void}) => {
  const chat = useChat()
  const hold = useHold(onHold)
  return (
    <button className={mine ? 'chip mine' : 'chip'} aria-pressed={mine} aria-label={`${key} ${count}`} onClick={() => toggle(chat, message, key)} {...hold}>{key} {count}</button>
  )
}

const Reactions = ({message}: {message: Message}) => {
  const [who, setWho] = useState(false)
  if (message.reactions.length === 0) return null
  return (
    <span className="reactions">
      {message.reactions.map(reaction => <Chip key={reaction.key} message={message} reaction={reaction} onHold={() => setWho(true)} />)}
      {who && <Sheet label="Who reacted" onClose={() => setWho(false)}>{() => <WhoReacted message={message} />}</Sheet>}
    </span>
  )
}

const QuickReactions = ({message, close}: {message: Message; close: () => void}) => {
  const chat = useChat()
  const [all, setAll] = useState(false)
  // Not again while the menu is open: a button must not change under the thumb.
  const [quick] = useState(() => quickReactions(chat.reactions.recent()))
  const pick = (key: string) => {
    void pickToned(chat, message, key).catch(warn)
    close()
  }
  const mine = new Set(message.reactions.filter(reaction => reaction.mine).map(({key}) => bare(key)))
  if (all) return <Suspense fallback={<p className="quiet pad">Loading…</p>}><EmojiPicker frequent={chat.reactions.frequent} onPick={pick} /></Suspense>
  return (
    <>
      <div className="quick-reactions">
        {quick.map(key => <button key={key} aria-pressed={mine.has(bare(key))} aria-label={`React with ${key}`} onClick={() => pick(asSent(message, key))}>{key}</button>)}
        <button aria-label="More emoji" onClick={() => setAll(true)}>＋</button>
      </div>
      {message.reactions.length > 0 && <WhoReacted message={message} />}
    </>
  )
}

export const reactionsFeature = [
  backgroundFacet.of({id: 'load-emoji', start: loadEarly}),
  messageExtrasFacet.of({id: 'reactions', place: 'below', Component: Reactions}),
  messageMenuTopFacet.of({id: 'quick-reactions', applies: (message, chat) => chat.reactions.canReact(message), Component: QuickReactions}),
]

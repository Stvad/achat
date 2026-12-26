import {lazy, Suspense, useState} from 'react'
import {useChat} from '@/app/context'
import {backgroundFacet, messageExtrasFacet, messageMenuTopFacet, shortcutsFacet} from '@/app/extensionPoints'
import {useHold} from '@/app/gestures'
import {Sheet} from '@/app/Sheet'
import type {ChatApi, Message, Reaction} from '@/chat/api'
import {useNames} from '../names'
import {bare, quickReactions} from './quick'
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

const toggle = (chat: ChatApi, message: Message, key: string) =>
  void chat.reactions.toggle(message, key).catch(e => console.warn('The reaction wasn’t sent', e))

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

/** Taking a reaction back needs the form it was sent in. */
const asSent = (message: Message, key: string) => message.reactions.find(reaction => reaction.mine && bare(reaction.key) === bare(key))?.key ?? key

const AllEmoji = ({message, chat, byKeyboard, close}: {message: Message; chat: ChatApi; byKeyboard?: boolean; close: () => void}) => (
  <Suspense fallback={<p className="quiet pad">Loading…</p>}>
    <EmojiPicker byKeyboard={byKeyboard} frequent={chat.reactions.frequent} onPick={key => {
      toggle(chat, message, asSent(message, key))
      close()
    }} />
  </Suspense>
)

const QuickReactions = ({message, close}: {message: Message; close: () => void}) => {
  const chat = useChat()
  const [all, setAll] = useState(false)
  // Not again while the menu is open: a button must not change under the thumb.
  const [quick] = useState(() => quickReactions(chat.reactions.recent()))
  const pick = (key: string) => {
    toggle(chat, message, key)
    close()
  }
  // Taking a reaction back needs the form it was sent in.
  const mine = new Map(message.reactions.filter(reaction => reaction.mine).map(({key}) => [bare(key), key]))
  if (all) return <AllEmoji message={message} chat={chat} close={close} />
  return (
    <>
      <div className="quick-reactions">
        {quick.map(key => <button key={key} aria-pressed={mine.has(bare(key))} aria-label={`React with ${key}`} onClick={() => pick(mine.get(bare(key)) ?? key)}>{key}</button>)}
        <button aria-label="More emoji" onClick={() => setAll(true)}>＋</button>
      </div>
      {message.reactions.length > 0 && <WhoReacted message={message} />}
    </>
  )
}

export const reactionsFeature = [
  shortcutsFacet.of({
    id: 'react', label: 'React', group: 'On a message', where: 'message', keys: 'r', applies: ({message, chat}) => chat.reactions.canReact(message!),
    run: ({message, chat, show}) => show({
      label: 'React',
      Component: ({close}) => <AllEmoji byKeyboard message={message!} chat={chat} close={close} />,
    }),
  }),
  backgroundFacet.of({id: 'load-emoji', start: loadEarly}),
  messageExtrasFacet.of({id: 'reactions', place: 'below', Component: Reactions}),
  messageMenuTopFacet.of({id: 'quick-reactions', applies: (message, chat) => chat.reactions.canReact(message), Component: QuickReactions}),
]

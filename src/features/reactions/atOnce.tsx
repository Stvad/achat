import {useState, useSyncExternalStore} from 'react'
import {useChat} from '@/app/context'
import type {Subjects} from '@/app/extensionPoints'
import {useSettled} from '@/app/settled'
import {SettingsSection} from '@/app/SettingsSection'
import {Sheet} from '@/app/Sheet'
import type {Message} from '@/chat/api'
import {defaultReaction, saveDefaultReaction} from './defaultReaction'
import {EmojiPicker} from './picker'
import {asSent, pickToned, yours} from './quick'

/** A little longer than `reactions.css` takes. */
const SHOWN_MS = 1000
/** The last reaction given at once, while it shows. By the server's id of the message: the others are used again in each conversation. */
let popped: {eventId: string | null; emoji: string; nth: number} | null = null
let timer: ReturnType<typeof setTimeout> | undefined
const listeners = new Set<() => void>()
const show = (next: typeof popped) => {
  clearTimeout(timer)
  if (next) timer = setTimeout(() => show(null), SHOWN_MS)
  popped = next
  listeners.forEach(tell => tell())
}
const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}

const lieOverBubble = (over: HTMLElement | null) => {
  const bubble = over?.closest('.message')?.querySelector<HTMLElement>('.bubble')
  if (bubble) Object.assign(over!.style, {left: `${bubble.offsetLeft}px`, top: `${bubble.offsetTop}px`, width: `${bubble.offsetWidth}px`, height: `${bubble.offsetHeight}px`})
}
/** Others hear of it, so it has to be seen also by somebody who tapped twice by mistake: the reaction itself can be under the finger, or
 *  below the screen. */
export const Popped = ({message: {eventId}}: {message: Message}) => {
  const now = useSyncExternalStore(subscribe, () => (popped?.eventId === eventId ? popped : null))
  return now && <span key={now.nth} ref={lieOverBubble} className="popped" aria-hidden><span>{now.emoji}</span></span>
}

/** Reacts with the default emoji, or takes that back. */
export const reactAtOnce = async ({message, chat}: Subjects['message']): Promise<void> => {
  const emoji = defaultReaction()
  if (emoji === null) return
  const key = asSent(yours(message), emoji) ?? emoji
  const isGiven = !chat.reactions.isMine(message, key)
  const mine = isGiven ? {eventId: message.eventId, emoji: key, nth: (popped?.nth ?? 0) + 1} : null
  show(mine)
  try {
    await pickToned(chat, message, key)
  } catch (error) {
    console.warn('The reaction wasn’t sent', error)
    // Without a connection, it can be on its way all the same.
    if (chat.reactions.isMine(message, key) === isGiven) return
    if (mine && popped === mine) show(null)
    throw new Error(isGiven ? `Your ${key} wasn’t sent.` : `Your ${key} wasn’t taken back.`, {cause: error})
  }
}

/** Only where there's a finger to tap with. */
export const DefaultReactionSetting = () => (navigator.maxTouchPoints > 0 ? <Setting /> : null)
const Setting = () => {
  const {reactions} = useChat()
  const [emoji, setEmoji] = useState(defaultReaction)
  const [isChoosing, setChoosing] = useState(false)
  const [unsaved, setUnsaved] = useState(false)
  const settled = useSettled<HTMLDivElement>()
  const choose = (chosen: string | null) => {
    setUnsaved(!saveDefaultReaction(chosen))
    setEmoji(defaultReaction())
  }
  return (
    <SettingsSection title="Default reaction">
      <p>{emoji === null ? 'Off. Tapping a message twice does nothing.' : `Tap a message twice to react with ${emoji}. Twice again takes it back.`}</p>
      <div className="choices" {...settled}>
        <button className="secondary" aria-haspopup="dialog" onClick={() => setChoosing(true)}>{emoji === null ? 'Choose an emoji' : 'Change'}</button>
        {emoji !== null && <button className="secondary" onClick={() => choose(null)}>Turn off</button>}
      </div>
      {unsaved && <p className="error" role="alert">That couldn’t be saved on this device.</p>}
      <p className="quiet">Only for this device.</p>
      {isChoosing && <Sheet label="Default reaction" onClose={() => {
        setChoosing(false)
        setEmoji(defaultReaction()) // a skin tone can be chosen in there, too
      }}>{close => (
        // Something that isn't the search takes the focus, or a phone would show its keyboard over the emoji.
        <div tabIndex={-1} className="choosing-emoji" ref={first => first?.setAttribute('autofocus', '')}>
          <EmojiPicker frequent={reactions.frequent} onPick={chosen => {
            choose(chosen)
            close()
          }} />
        </div>
      )}</Sheet>}
    </SettingsSection>
  )
}

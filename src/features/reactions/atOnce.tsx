import {useState, useSyncExternalStore} from 'react'
import {useChat} from '@/app/context'
import type {Subjects} from '@/app/extensionPoints'
import {SettingsSection} from '@/app/SettingsSection'
import {Sheet} from '@/app/Sheet'
import {keyboards, showCombination, useKeysOf} from '@/app/shortcuts'
import type {Message} from '@/chat/api'
import {defaultReaction, saveDefaultReaction} from './defaultReaction'
import {EmojiPicker} from './picker'
import {asSent, pickToned, yours} from './quick'

/** The last reaction given at once, for as long as it shows. */
let popped: {messageId: string; emoji: string; nth: number} | null = null
const listeners = new Set<() => void>()
const show = (next: typeof popped) => {
  popped = next
  listeners.forEach(tell => tell())
}
const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}

/** Others hear of it, so it has to be seen also by somebody who tapped twice by mistake: the reaction itself can be under the finger, or
 *  below the screen. */
export const Popped = ({message: {id}}: {message: Message}) => {
  const now = useSyncExternalStore(subscribe, () => (popped?.messageId === id ? popped : null))
  return now && <span key={now.nth} className="popped" aria-hidden onAnimationEnd={() => { if (popped === now) show(null) }}><span>{now.emoji}</span></span>
}

/** Reacts with the default emoji, or takes that back. */
export const reactAtOnce = async ({message, chat}: Subjects['message']): Promise<void> => {
  const emoji = defaultReaction()
  if (emoji === null) return
  const sent = asSent(yours(message), emoji)
  const key = sent ?? emoji
  const mine = sent === undefined ? {messageId: message.id, emoji: key, nth: (popped?.nth ?? 0) + 1} : null
  show(mine)
  try {
    await pickToned(chat, message, key)
  } catch (error) {
    if (mine && popped === mine) show(null)
    throw error
  }
}

export const DefaultReactionSetting = () => {
  const {reactions} = useChat()
  const [emoji, setEmoji] = useState(defaultReaction)
  const [isChoosing, setChoosing] = useState(false)
  const [unsaved, setUnsaved] = useState(false)
  const keys = useKeysOf()('message', 'default-reaction')
  const choose = (chosen: string | null) => {
    setEmoji(chosen)
    setUnsaved(!saveDefaultReaction(chosen))
  }
  return (
    <SettingsSection title="Default reaction">
      {emoji === null ? <p>Off. Tapping a message twice does nothing.</p>
        : <p>With a finger, tap a message twice to react with {emoji}. Twice again takes it back.{keyboards.matches && keys && ` With a keyboard, ${showCombination(keys)} does it to the message you’ve selected.`}</p>}
      <div className="choices">
        <button className="secondary" aria-haspopup="dialog" onClick={() => setChoosing(true)}>{emoji === null ? 'Choose an emoji' : 'Change'}</button>
        {emoji !== null && <button className="secondary" onClick={() => choose(null)}>Turn off</button>}
      </div>
      {unsaved && <p className="error" role="alert">That couldn’t be saved on this device.</p>}
      <p className="quiet">Only for this device.</p>
      {isChoosing && <Sheet label="Default reaction" onClose={() => setChoosing(false)}>{close => <EmojiPicker frequent={reactions.frequent} onPick={chosen => {
        choose(chosen)
        close()
      }} />}</Sheet>}
    </SettingsSection>
  )
}

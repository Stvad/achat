import {useEffect, useRef, useState} from 'react'
import {useChat, useChatData, useDraft} from '@/app/context'
import {messageExtrasFacet, roomStatusFacet, settingsFacet} from '@/app/extensionPoints'
import {SettingsSection} from '@/app/SettingsSection'
import type {Message, Sharing} from '@/chat/api'
import {useNames} from '../names'
import './reading.css'

const MANY = 3

const SeenBy = ({message: {roomId, seenBy}}: {message: Message}) => {
  const names = useNames(roomId, {wanted: seenBy.length > 0})
  if (seenBy.length === 0) return null
  return <span className="seen">{seenBy.length > MANY ? `Seen by ${seenBy.length} people` : `Seen by ${names(seenBy)}`}</span>
}

const REPEAT_MS = 3000
const PAUSED_MS = 5000

/** Tells others while the text box is changing. Renders nothing. */
const TellTyping = ({roomId}: {roomId: string}) => {
  const {reading} = useChat()
  const {text} = useDraft(roomId)
  const before = useRef(text)
  const toldAt = useRef(0)
  useEffect(() => {
    if (before.current === text) return
    before.current = text
    const tell = (typing: boolean) => {
      toldAt.current = typing ? Date.now() : 0
      reading.setTyping(roomId, typing).catch(() => {}) // Not worth interrupting anyone's writing for.
    }
    if (!text.trim()) return toldAt.current ? tell(false) : undefined
    if (Date.now() - toldAt.current > REPEAT_MS) tell(true)
    const paused = setTimeout(() => tell(false), PAUSED_MS)
    return () => clearTimeout(paused)
  }, [reading, roomId, text])
  return null
}

const Typing = ({roomId}: {roomId: string}) => {
  const typing = useChatData(chat => chat.reading.typing(roomId), [roomId])
  const names = useNames(roomId, {wanted: typing.length > 0})
  return (
    <>
      <TellTyping roomId={roomId} />
      {typing.length > 0 && <p className="typing" role="status"><span>{typing.length > MANY ? 'Several people' : names(typing)}</span><span>{typing.length > 1 ? ' are' : ' is'} typing…</span></p>}
    </>
  )
}

const Share = ({what, label, on, off}: {what: keyof Sharing; label: string; on: string; off: string}) => {
  const {reading} = useChat()
  const [shared, setShared] = useState(() => reading.sharing()[what])
  const [problem, setProblem] = useState('')
  const change = async () => {
    setProblem('')
    setShared(!shared)
    await reading.share({[what]: !shared}).then(isKept => !isKept && setProblem('That couldn’t be saved, so it’s only until achat starts again.'), () => setProblem('That didn’t work yet. Reload to try again.'))
  }
  return (
    <label className="share">
      <input type="checkbox" checked={shared} onChange={() => void change()} />
      <span><b>{label}</b> {shared ? on : off}{problem && <span className="error"> {problem}</span>}</span>
    </label>
  )
}

const WhatOthersSee = () => (
  <SettingsSection title="What others see">
    <Share what="reading" label="How far you’ve read." on="People in a room see which messages you’ve seen, and roughly when."
      off="Only you know. Your other devices still do, and so does your server." />
    <Share what="typing" label="That you’re typing." on="People in a room see it while you write, and in which thread, not what you write." off="Nobody is told." />
    <p className="quiet">Only for this device. Your others have their own switches.</p>
  </SettingsSection>
)

export const readingFeature = [
  messageExtrasFacet.of({id: 'seen-by', place: 'below', Component: SeenBy}),
  roomStatusFacet.of({id: 'typing', Component: Typing}),
  settingsFacet.of({id: 'what-others-see', Component: WhatOthersSee}),
]

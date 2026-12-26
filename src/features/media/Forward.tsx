import {useEffect, useRef} from 'react'
import {useChat, useChatData} from '@/app/context'
import {RoomPicker} from '@/app/RoomPicker'
import {panelHref, roomHref} from '@/app/route'
import type {Message} from '@/chat/api'
import {useAttempt} from '../useAttempt'
import {stagingOf} from './staging'

const KINDS = ['m.image', 'm.video', 'm.file']
export const canForward = ({kind, attachment, eventId}: Message) => KINDS.includes(kind) && !!attachment && eventId !== null

export const FORWARD = 'forward'
export const openForward = ({roomId, eventId}: Message) => { location.hash = panelHref(roomId, FORWARD, eventId!) }

/** Picking a conversation only puts the file there, ready to send. The words under it stay behind:
 *  they're the sender's, and would go out as this person's own. */
export const Forward = ({roomId, argument}: {roomId: string; argument: string | null}) => {
  const chat = useChat()
  const message = useChatData(c => c.messages(roomId).find(({eventId}) => argument !== null && eventId === argument), [roomId, argument])
  const {busy, error, attempt} = useAttempt()
  const open = useRef(false)
  useEffect(() => {
    open.current = true
    return () => { open.current = false }
  }, [])
  if (!message || !canForward(message)) return <p className="quiet pad">This isn’t loaded. Go back and forward it from the conversation.</p>
  const pick = (target: string) => void attempt(async () => {
    const blob = await chat.media(message)
    if (!open.current) return // left while it was loading
    stagingOf(chat).add(target, [new File([blob], message.attachment!.filename, {type: blob.type})])
    // In place of this panel, so that going back leads to where the file came from.
    location.replace(roomHref(target))
  })
  if (busy) return <p className="quiet pad" role="status">Loading {message.attachment!.filename}…</p>
  return (
    <>
      {error && <p className="error pad" role="alert">{error}</p>}
      <RoomPicker onPick={pick} />
    </>
  )
}

import {useState} from 'react'
import {useChat, useChatData} from '@/app/context'
import {messageActionsFacet, roomStatusFacet} from '@/app/extensionPoints'
import {useLasting} from '@/app/useLasting'
import type {Message} from '@/chat/api'
import './unsent.css'

/** Longer than it takes to send something that nothing holds up. */
const PATIENCE_MS = 1000
const MOST_LETTERS = 60
const shortened = (body: string) => {
  const letters = [...body.trim()]
  return letters.length > MOST_LETTERS ? `${letters.slice(0, MOST_LETTERS).join('').trimEnd()}…` : letters.join('')
}

const NotSent = ({message, more, roomId}: {message: Message; more: number; roomId: string}) => {
  const {outbox, threads: {here}} = useChat()
  const holdsUp = useLasting(useChatData(chat => chat.outbox.isHeldUp(roomId), [roomId]), PATIENCE_MS)
  const [error, setError] = useState('')
  const {body, threadId, notSentBecause: why} = message
  const run = (act: typeof outbox.retry) => {
    setError('')
    act(message).catch((e: Error) => setError(e.message))
  }
  return (
    <aside className="unsent">
      <p role="status">“{shortened(body)}” wasn’t sent{threadId !== here && (threadId === null ? ' in the room' : ' in a thread')}{why && `: ${why}`}.{more > 0 && ` Nor ${more > 1 ? `were ${more}` : 'was one'} more.`}{holdsUp && ' What you wrote after it waits.'}</p>
      <button className="chip" onClick={() => run(outbox.retry)}>Try again</button>
      <button className="chip" onClick={() => run(outbox.drop)}>Don’t send</button>
      {error && <p className="error" role="alert">{error}</p>}
    </aside>
  )
}
/** The message itself can be far up, and what was written after it only says that it's being sent. */
const FirstNotSent = ({roomId}: {roomId: string}) => {
  const [first, ...others] = useChatData(({outbox}) => outbox.failed(roomId), [roomId])
  return first && <NotSent key={first.id} message={first} more={others.length} roomId={roomId} />
}

export const unsentFeature = [
  roomStatusFacet.of({id: 'not-sent', Component: FirstNotSent}),
  messageActionsFacet.of({
    id: 'retry', label: 'Try again', applies: (message, chat) => chat.outbox.canRetry(message) && chat.identities.mayWrite(message.roomId),
    run: (message, {chat}) => chat.outbox.retry(message),
  }),
  messageActionsFacet.of({
    id: 'drop', label: 'Don’t send', destructive: true, applies: (message, chat) => chat.outbox.canDrop(message),
    run: (message, {chat}) => chat.outbox.drop(message),
  }),
]

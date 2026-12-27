import {useState} from 'react'
import {useAction, usePlaceOf} from '@/app/actions'
import {composersOf, useChat, useChatData, useComposers, useJump, useWholeChat} from '@/app/context'
import {actionsFacet, roomStatusFacet} from '@/app/extensionPoints'
import {useLasting} from '@/app/useLasting'
import type {ChatApi, Message} from '@/chat/api'
import {canKeepAsDraft, keepAsDraft} from './keepAsDraft'
import './unsent.css'

/** Longer than it takes to send something that nothing holds up. */
const PATIENCE_MS = 1000
const MOST_LETTERS = 60
const shortened = (body: string) => {
  const letters = [...body.trim()]
  return letters.length > MOST_LETTERS ? `${letters.slice(0, MOST_LETTERS).join('').trimEnd()}…` : letters.join('')
}

/** Those whose file is on its way back to the drafts, by what they were called before they were sent. */
const beingKept = new Set<string | null>()

const NotSent = ({message, more, roomId}: {message: Message; more: number; roomId: string}) => {
  const chat = useChat()
  const {outbox, threads: {here}} = chat
  const at = usePlaceOf(message)
  const [retry, drop] = [useAction('message', 'retry', at), useAction('message', 'drop', at)]
  const holdsUp = useLasting(useChatData(chat => chat.outbox.isHeldUp(roomId), [roomId]), PATIENCE_MS)
  const [error, setError] = useState('')
  const {body, threadId, eventId, transactionId, notSentBecause: why} = message
  const whole = useWholeChat()
  const jump = useJump()
  /** A change to a message that has been sent. */
  const refused = outbox.refusedText(message)
  /** In a room that was closed meanwhile it can't be sent again, but it can go along to the new one. */
  const canKeep = useChatData(chat => chat.room(roomId)?.replaced === true, [roomId]) && canKeepAsDraft(message) && !refused
  const composers = useComposers()
  const [isBeingKept, setIsBeingKept] = useState(beingKept.has(transactionId))
  /** First kept there and then dropped here, or it could be on neither side. For a file that's too large to keep, that's when it's
   *  sent or taken out. */
  const keep = async () => {
    beingKept.add(transactionId)
    setIsBeingKept(true)
    try {
      await (await keepAsDraft(chat, composers, message)).kept
      await outbox.drop(message)
    } finally {
      beingKept.delete(transactionId)
      setIsBeingKept(false)
    }
  }
  const goOn = () => {
    const itsOwn = threadId === null ? composersOf(whole) : composersOf(whole).in(threadId)
    // Its own text is none, so the words count as typed, and starting something else keeps them.
    itsOwn.start(roomId, {id: message.attachment ? 'edit-caption' : 'edit', message, label: 'Editing your message', text: ''})
    itsOwn.setText(roomId, refused!.body)
    refused!.mentions?.forEach(mention => itsOwn.mention(roomId, mention))
    run(() => outbox.drop(message))
    if (threadId !== here) void jump(roomId, eventId!)
  }
  const run = (act: () => Promise<void>) => {
    setError('')
    act().catch((e: Error) => setError(e.message))
  }
  return (
    <aside className="unsent">
      <p role="status">{refused && 'Your change '}“{shortened(body)}” wasn’t sent{threadId !== here && (threadId === null ? ' in the room' : ' in a thread')}{why && `: ${why}`}.{more > 0 && ` Nor ${more > 1 ? `were ${more}` : 'was one'} more.`}{holdsUp && ' What you wrote after it waits.'}</p>
      {retry && <button className="chip" onClick={() => run(retry)}>Try again</button>}
      {refused && <button className="chip" onClick={goOn}>Edit</button>}
      {canKeep && <button className="chip" disabled={isBeingKept} onClick={() => run(keep)}>Keep as a draft</button>}
      {drop && <button className="chip" onClick={() => run(drop)}>Don’t send</button>}
      {error && <p className="error" role="alert">{error}</p>}
    </aside>
  )
}
/** The message itself can be far up, and what was written after it only says that it's being sent. */
const FirstNotSent = ({roomId}: {roomId: string}) => {
  const [first, ...others] = useChatData(({outbox}) => outbox.failed(roomId), [roomId])
  return first && <NotSent key={first.id} message={first} more={others.length} roomId={roomId} />
}

/** It isn't lost, but nobody would know that they have to look there. */
const SentTooLate = ({roomId}: {roomId: string}) => {
  const [chat, composers] = [useChat(), useComposers()]
  const {replaced} = chat
  const [first, ...others] = useChatData(({replaced}) => replaced.tooLate(roomId), [roomId])
  const [error, setError] = useState('')
  if (!first) return null
  const keep = () => {
    setError('')
    keepAsDraft(chat, composers, first).then(() => replaced.settle(first), (e: Error) => setError(e.message))
  }
  return (
    <aside className="unsent">
      <p role="status">“{shortened(first.body)}” was sent after this chat was closed, so maybe nobody reads it.{others.length > 0 && ` So ${others.length > 1 ? `were ${others.length}` : 'was one'} more.`}</p>
      {canKeepAsDraft(first) && <button className="chip" onClick={keep}>Keep as a draft</button>}
      <button className="chip" onClick={() => replaced.settle(first)}>Leave it</button>
      {error && <p className="error" role="alert">{error}</p>}
    </aside>
  )
}

const whatIsLost = (message: Message, {outbox}: ChatApi) => outbox.refusedText(message) ? 'Give up on this change? The message stays as it was.' : 'Give up on this message? It’s gone then.'

export const unsentFeature = [
  roomStatusFacet.of({id: 'not-sent', Component: FirstNotSent}),
  roomStatusFacet.of({id: 'sent-too-late', Component: SentTooLate}),
  actionsFacet.of({
    about: 'message', id: 'retry', label: 'Try again', applies: ({message, chat}) => chat.outbox.canRetry(message) && chat.identities.mayWrite(message.roomId),
    run: ({message, chat}) => chat.outbox.retry(message),
  }, {precedence: -1}), // at the top: it's what someone opens the menu of such a message for
  actionsFacet.of({
    about: 'message', id: 'drop', label: 'Don’t send', destructive: true, applies: ({message, chat}) => chat.outbox.canDrop(message),
    run: async ({message, chat}) => {
      // Not while it's on its way: it could be sent before anyone has answered.
      if (message.status === 'sending' || confirm(whatIsLost(message, chat))) await chat.outbox.drop(message)
    },
  }),
]

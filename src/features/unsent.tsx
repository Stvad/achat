import {useState, useSyncExternalStore} from 'react'
import {useAction, usePlaceOf} from '@/app/actions'
import {ask, useAsk, type Question} from '@/app/ask'
import {composersOf, useChat, useChatData, useComposers, useJump, useWholeChat} from '@/app/context'
import {actionsFacet, noticesFacet, roomStatusFacet} from '@/app/extensionPoints'
import {messageHref} from '@/app/route'
import {useLasting} from '@/app/useLasting'
import type {ChatApi, LostUpload, Message} from '@/chat/api'
import {calledBy} from '@/chat/words'
import {canKeepAsDraft, keepAsDraft} from './keepAsDraft'
import './unsent.css'

/** Longer than it takes to send something that nothing holds up. */
const PATIENCE_MS = 1000
const MOST_LETTERS = 60
const shortened = (body: string) => {
  const letters = [...body.trim()]
  return letters.length > MOST_LETTERS ? `${letters.slice(0, MOST_LETTERS).join('').trimEnd()}…` : letters.join('')
}
/** Those on their way to the drafts. They stay so for whoever leaves the room and comes back meanwhile. */
const beingKept = new Set<string>()
const keptListeners = new Set<() => void>()
const listenToKept = (listener: () => void) => {
  keptListeners.add(listener)
  return () => void keptListeners.delete(listener)
}
const setBeingKept = (id: string, is: boolean) => {
  if (is) beingKept.add(id)
  else beingKept.delete(id)
  keptListeners.forEach(tell => tell())
}
/** Puts a message with the drafts, and only then lets go of it here, or it could be on neither side. For a file that can't be kept
 *  on the device, that's when it's sent or taken out. */
const useKeeping = (message: Message, letGo: () => void | Promise<void>) => {
  const [chat, composers] = [useChat(), useComposers()]
  // Not `message.id`, which another room can have for something else.
  const id = (message.transactionId ?? message.eventId)!
  const isBeingKept = useSyncExternalStore(listenToKept, () => beingKept.has(id))
  const keep = async () => {
    setBeingKept(id, true)
    try {
      await (await keepAsDraft(chat, composers, message)).kept
      await letGo()
    } finally {
      setBeingKept(id, false)
    }
  }
  return {isBeingKept, keep}
}
const useRun = () => {
  const [error, setError] = useState('')
  const run = (act: () => Promise<void>) => {
    setError('')
    act().catch((e: Error) => setError(e.message))
  }
  return {error, run}
}

const whereFrom = (here: string | null, {threadId}: Pick<Message, 'threadId'>) => threadId !== here && (threadId === null ? ' in the room' : ' in a thread')

const NotSent = ({message, more, roomId}: {message: Message; more: number; roomId: string}) => {
  const {outbox, threads: {here}} = useChat()
  const at = usePlaceOf(message)
  const [retry, drop] = [useAction('message', 'retry', at), useAction('message', 'drop', at)]
  const holdsUp = useLasting(useChatData(chat => chat.outbox.isHeldUp(roomId), [roomId]), PATIENCE_MS)
  const {error, run} = useRun()
  const {threadId, eventId, notSentBecause: why} = message
  const whole = useWholeChat()
  const jump = useJump()
  /** A change to a message that has been sent. */
  const refused = outbox.refusedText(message)
  /** In a room that was closed meanwhile it can't be sent again, but it can go along to the new one. */
  const canKeep = useChatData(chat => chat.room(roomId)?.replaced === true, [roomId]) && canKeepAsDraft(message) && !refused
  const {isBeingKept, keep} = useKeeping(message, () => outbox.drop(message))
  const goOn = () => {
    const itsOwn = threadId === null ? composersOf(whole) : composersOf(whole).in(threadId)
    // Its own text is none, so the words count as typed, and starting something else keeps them.
    itsOwn.start(roomId, {id: message.attachment ? 'edit-caption' : 'edit', message, label: 'Editing your message', text: ''})
    itsOwn.setText(roomId, refused!.body)
    refused!.mentions?.forEach(mention => itsOwn.mention(roomId, mention))
    run(() => outbox.drop(message))
    if (threadId !== here) void jump(roomId, eventId!)
  }
  return (
    <aside className="unsent">
      <p role="status">{refused && 'Your change '}“{shortened(calledBy(message))}” wasn’t sent{whereFrom(here, message)}{why && `: ${why}`}.{more > 0 && ` Nor ${more > 1 ? `were ${more}` : 'was one'} more.`}{holdsUp && ' What you wrote after it waits.'}</p>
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

/** The engine goes on trying by itself, and wouldn't ever say that it's in vain: a server that refuses a large file by cutting it
 *  off looks like a bad connection. */
const Stuck = ({message, status, holdsUp}: NonNullable<ReturnType<ChatApi['uploads']['stuck']>>) => {
  const chat = useChat()
  const {here} = chat.threads
  const drop = useAction('message', 'drop', usePlaceOf(message))
  const {error, run} = useRun()
  const ask = useAsk()
  /** The action itself doesn't ask about what's just being sent. Here it's named by achat, not chosen by the person. */
  const giveUp = async () => { if (message.status !== 'sending' || await ask(whatIsLost(message, chat))) await drop!() }
  return (
    <aside className="unsent">
      <p role="status">“{shortened(calledBy(message))}”{whereFrom(here, message)} wasn’t sent yet: {status === null ? 'The upload keeps breaking off' : `The server can’t take it right now (error ${status})`}. achat goes on trying while it’s open.{status === null && ' A better connection or a smaller file may help.'}{holdsUp && ' What you wrote after it waits.'}</p>
      {drop && <button className="chip" onClick={() => run(giveUp)}>Don’t send</button>}
      {error && <p className="error" role="alert">{error}</p>}
    </aside>
  )
}
const FirstStuck = ({roomId}: {roomId: string}) => {
  const stuck = useChatData(({uploads}) => uploads.stuck(roomId), [roomId])
  return stuck && <Stuck key={stuck.message.id} {...stuck} />
}

const whyLost = (status: number | null) => status === 413 ? 'It’s larger than the server takes' : status === null || status === 404 ? 'It took too long' : `The server didn’t take it (error ${status})`
/** The others have its message, with a picture at best, and nobody can open it. */
const NeverGotThere = ({upload, more}: {upload: LostUpload & {place: NonNullable<LostUpload['place']>}; more: number}) => {
  const {uploads, threads: {here}} = useChat()
  const {error, run} = useRun()
  const {place: {name, threadId}, status, isBusy} = upload
  const ask = useAsk()
  const giveUp = async () => {
    if (await ask({title: `Delete “${shortened(name)}” for everyone?`, about: ['It never fully arrived, so nobody can open it. Its message goes too.'], yes: 'Delete for everyone', isForGood: true})) await uploads.giveUp(upload)
  }
  return (
    <aside className="unsent">
      <p role="status">“{shortened(name)}”{whereFrom(here, {threadId})} didn’t get through, so nobody can open it: {whyLost(status)}.{more > 0 && ` Nor did ${more} more.`}</p>
      <button className="chip" disabled={isBusy} onClick={() => run(() => uploads.sendAgain(upload))}>{isBusy ? 'One moment…' : 'Send again'}</button>
      <button className="chip" disabled={isBusy} onClick={() => run(giveUp)}>Delete</button>
      {error && <p className="error" role="alert">{error}</p>}
    </aside>
  )
}
const FirstLost = ({roomId}: {roomId: string}) => {
  const [first, ...others] = useChatData(({uploads}) => uploads.lost(roomId), [roomId])
  return first?.place && <NeverGotThere key={first.address} upload={{...first, place: first.place}} more={others.length} />
}
/** Above the list of rooms, because nobody would look for it in a room. */
const LostSomewhere = () => {
  const chat = useChat()
  const [first, room] = useChatData(({uploads, room, ready}) => {
    const [first] = uploads.lost()
    // Whoever has left can't look at it there.
    return [first, first?.place && ready() ? room(first.place.roomId) : undefined] as const
  }, [])
  const {run} = useRun()
  if (!first) return null
  const {place} = first
  return (
    <aside className="banner">
      <span>{place ? `“${shortened(place.name)}”` : 'A file you sent'}{room && ` in “${room.name}”`} didn’t get through, so nobody can open it.</span>
      <span className="choices">
        {place && room !== null ? <a className="chip" href={messageHref(place.roomId, place.eventId)}>Show</a> : <button className="chip" onClick={() => run(() => chat.uploads.giveUp(first))}>OK</button>}
      </span>
    </aside>
  )
}
/** It isn't lost, but nobody would know that they have to look there. */
const SentTooLate = ({message, others}: {message: Message; others: readonly Message[]}) => {
  const more = others.length
  const {replaced} = useChat()
  const {error, run} = useRun()
  const {isBeingKept, keep} = useKeeping(message, () => replaced.settle(message))
  return (
    <aside className="unsent">
      <p role="status">“{shortened(calledBy(message))}” was sent after this chat was closed, so maybe nobody reads it.{more > 0 && ` So ${more > 1 ? `were ${more}` : 'was one'} more.`}</p>
      {canKeepAsDraft(message) && <button className="chip" disabled={isBeingKept} onClick={() => run(keep)}>Keep as a draft</button>}
      <button className="chip" onClick={() => replaced.settle(message)}>Leave it</button>
      {more > 0 && <button className="chip" onClick={() => replaced.settle(others.at(-1)!)}>Leave all</button>}
      {error && <p className="error" role="alert">{error}</p>}
    </aside>
  )
}
const FirstSentTooLate = ({roomId}: {roomId: string}) => {
  const [first, ...others] = useChatData(({replaced}) => replaced.tooLate(roomId), [roomId])
  return first && <SentTooLate key={first.id} message={first} others={others} />
}

const whatIsLost = (message: Message, {outbox}: ChatApi): Question => outbox.refusedText(message)
  ? {title: 'Give up on your change to this message?', about: ['The message stays as it was.'], yes: 'Give up the change', isForGood: true}
  : {title: `Delete “${shortened(calledBy(message))}” without sending it?`, about: ['You can’t get it back.'], yes: 'Delete it', isForGood: true}

export const unsentFeature = [
  roomStatusFacet.of({id: 'not-sent', Component: FirstNotSent}),
  roomStatusFacet.of({id: 'not-through', Component: FirstStuck}),
  roomStatusFacet.of({id: 'never-got-there', Component: FirstLost}),
  noticesFacet.of({id: 'never-got-there', Component: LostSomewhere}),
  roomStatusFacet.of({id: 'sent-too-late', Component: FirstSentTooLate}),
  actionsFacet.of({
    about: 'message', id: 'retry', label: 'Try again', applies: ({message, chat}) => chat.outbox.canRetry(message) && chat.identities.mayWrite(message.roomId),
    run: ({message, chat}) => chat.outbox.retry(message),
  }, {precedence: -1}), // at the top: it's what someone opens the menu of such a message for
  actionsFacet.of({
    about: 'message', id: 'drop', label: 'Don’t send', destructive: true, applies: ({message, chat}) => chat.outbox.canDrop(message),
    run: async ({message, chat}) => {
      // Not while it's on its way: it could be sent before anyone has answered.
      if (message.status === 'sending' || await ask(() => whatIsLost(message, chat))) await chat.outbox.drop(message)
    },
  }),
]

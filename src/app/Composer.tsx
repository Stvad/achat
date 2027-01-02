import {useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent} from 'react'
import {wordsToSend} from './beforeSending'
import {Contributions} from './Boundary'
import type {OutgoingText} from '@/chat/api'
import {useChat, useComposers, useDraft, useFacet} from './context'
import {beforeSendingFacet, composerActionsFacet, composerModesFacet, sentAlongFacet} from './extensionPoints'
import {ExtensionError} from './extensions/shapes'
import {PlusMenu} from './PlusMenu'
import {hasComeBack, routeNow} from './route'
import {isTooSoon, SECOND_TAP_MS, settle} from './settled'
import {isSecondEnter} from './shortcuts/typing'
import {isThreadForWriting, takeFocus} from './shortcuts/focus'
import {isToSend} from './shortcuts/keyboards'
import {isComposing} from './shortcuts/keys'
import {Instead} from './Instead'
import {useSuggestions} from './useSuggestions'

const touch = matchMedia('(pointer: coarse)')

/** The text box, with the controls beside it and what's offered above it. */
export const Composer = ({roomId, covered = false}: {roomId: string; covered?: boolean}) => {
  const chat = useChat()
  const actions = useFacet(composerActionsFacet)
  const modes = useFacet(composerModesFacet)
  const composers = useComposers()
  const {text, mode, mentions, answers} = useDraft(roomId)
  const [error, setError] = useState('')
  const box = useRef<HTMLTextAreaElement>(null)
  const controls = useRef<HTMLElement>(null)
  useEffect(() => {
    const holder = controls.current!
    const onClose = () => settle(holder)
    holder.addEventListener('close', onClose, true) // it doesn't bubble
    return () => holder.removeEventListener('close', onClose, true)
  }, [])
  /** `typed` is whether anything was written since. */
  const sent = useRef<{time: number; spot?: DOMRect; typed?: boolean}>({time: -Infinity})
  const {here} = chat.threads
  const inThread = here !== null
  const placeholder = inThread ? 'Reply in the thread' : 'Message'
  /** Then the focus is for what lies over it. */
  const startedCovered = useRef(covered)
  // Beside the room there are two, and someone who opened a thread wants this one. Not if it came back with the room.
  useEffect(() => {
    const isMeant = !startedCovered.current && (hasComeBack() ? null : routeNow().threadId) === here && takeFocus()
    if (isMeant || (inThread && isThreadForWriting())) box.current?.focus({preventScroll: true})
  }, [inThread, here])
  // Not for one from before, or making the window wider would move the cursor here from a thread.
  const focusedFor = useRef(mode)
  /** For an answer to this one the cursor was there already, and they can have gone on to something else since. */
  const awaited = useRef(answers)
  useEffect(() => {
    if (mode && mode !== focusedFor.current && mode.message.eventId !== awaited.current) box.current?.focus()
    focusedFor.current = mode
    awaited.current = answers
  }, [mode, answers])
  const suggestions = useSuggestions(roomId, box, {
    text,
    setText: text => {
      sent.current.typed = true
      composers.setText(roomId, text)
    },
    mention: composers.mention,
  })
  /** A box that opens with something in it has the cursor before that, but after what's written into it later.
   *  `setSelectionRange` would do it too, but in older versions of WebKit gives the box the focus. */
  useLayoutEffect(() => {
    const {value} = box.current!
    box.current!.value = ''
    box.current!.value = value
  }, [])
  const changes = useFacet(beforeSendingFacet)
  const along = useFacet(sentAlongFacet)
  const typed = text.trim()
  const threadId = chat.threads.here
  const [isAnswer, isChange] = [!!mode?.replyTo, !!mode && !mode.replyTo]
  /** What will be sent, if that isn't what was typed. It's above the text box, and then in the message. */
  const instead = useMemo(() => {
    if (!typed || isChange || !changes.length) return null
    const words = wordsToSend(changes, {typed, mentions, roomId, threadId, isAnswer})
    return words === typed ? null : words
  }, [changes, typed, mentions, isAnswer, isChange, roomId, threadId])
  const insteadId = useId()
  const send = (asTyped = false) => {
    setError('')
    composers.send(roomId, (now, about) => {
      // Nothing that didn't come from these words.
      const body = instead !== null && !asTyped && now.body === typed ? instead : now.body
      const outgoing = Object.assign({...now, body}, ...(isChange ? [] : along.map(one => one.add(body, {roomId, chat})))) as OutgoingText
      return about ? modes.find(({id}) => id === about.id)!.send(outgoing, about.message, chat) : chat.sendText(roomId, outgoing)
    }).then(() => along.forEach(one => one.sent({roomId, chat})), error => {
      const isBack = composers.read(roomId).text.includes(typed)
      setError(`${error instanceof ExtensionError ? error.message : 'That didn’t send.'} Your text ${isBack ? 'is back in the box' : 'comes back once what’s in the box is sent or cancelled'}.`)
    })
  }
  const sendByTap = ({timeStamp: time, currentTarget}: MouseEvent, asTyped?: boolean) => {
    sent.current = {time, spot: currentTarget.getBoundingClientRect()}
    send(asTyped)
  }
  /** What goes with a tap in here leaves the conversation under the finger, and the second half of a double tap would be for that. */
  const settleConversation = () => {
    const conversation = controls.current?.parentElement?.querySelector('.timeline-frame')
    if (conversation) settle(conversation)
  }
  /** Once the text is gone, another control stands where Send was, such as the microphone, or another text has
   *  come into the box. A finger that taps twice must not use the one or send the other. What was typed
   *  since is meant to go, and a dialog is there only if it was opened since. */
  const dropSecondTap = (event: MouseEvent) => {
    // Or it was meant for a sheet that has just closed, such as the one for sending files. A key isn't over anything.
    const byKey = event.type === 'click' && event.detail === 0
    if (!byKey && isTooSoon(event.currentTarget, event) && !(event.target as Element).closest('dialog, textarea')) return event.stopPropagation()
    const {time, spot, typed} = sent.current
    if ((text && typed) || (event.target as Element).closest('dialog')) return
    const isThere = !!spot && event.clientX >= spot.left && event.clientX <= spot.right && event.clientY >= spot.top && event.clientY <= spot.bottom
    if (isThere && event.timeStamp - time < SECOND_TAP_MS) event.stopPropagation()
  }
  const onKeyDown = (event: KeyboardEvent) => {
    if (isComposing(event.nativeEvent) || suggestions.onKey(event)) return
    if (event.key === 'Escape' && (mode || answers !== null)) {
      event.preventDefault() // or it would mean something else after that (`src/app/shortcuts`)
      return composers.finish(roomId)
    }
    if (!isToSend(event)) return
    event.preventDefault()
    const {time, typed} = sent.current
    // The same with a key that is held down or pressed twice.
    if (event.repeat || isSecondEnter(event) || (!typed && event.timeStamp - time < SECOND_TAP_MS)) return
    sent.current = {time: event.timeStamp}
    send()
  }
  return (
    <footer className="composer" ref={controls} data-editing={isChange || undefined} onPointerDownCapture={dropSecondTap} onClickCapture={dropSecondTap}>
      {error && <p className="error" role="alert">{error}</p>}
      {suggestions.list}
      {changes.length > 0 && <span className="unseen" role="status">{instead !== null && 'Will be sent changed'}</span>}
      {instead !== null && <Instead id={insteadId} typed={typed} words={instead} cursorAt={suggestions.cursorAt - text.indexOf(typed)} onSendAsTyped={event => {
        settleConversation()
        sendByTap(event, true)
      }} />}
      {mode && <p className="mode"><span>{mode.label}{mode.quote && <q>{mode.quote}</q>}</span><button className="chip" onClick={() => {
        settleConversation()
        settle(controls.current!) // what was typed before comes back, and with it a button to send it, right here
        composers.finish(roomId)
      }}>Cancel</button></p>}
      <PlusMenu roomId={roomId} onError={setError} />
      <Contributions items={actions} props={{roomId}} />
      <textarea ref={box} rows={1} {...suggestions.field} onKeyDown={onKeyDown}
        placeholder={placeholder} aria-label={placeholder} aria-describedby={instead === null ? undefined : insteadId} enterKeyHint={touch.matches ? 'enter' : 'send'} />
      {/* Without this it would take the focus from the text box, and a phone would close its keyboard. */}
      <button className="primary" onMouseDown={event => event.preventDefault()} onClick={event => sendByTap(event)} aria-describedby={instead === null ? undefined : insteadId} disabled={!typed}>Send</button>
    </footer>
  )
}

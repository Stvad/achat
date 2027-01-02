import {useLayoutEffect, useMemo, useRef, type MouseEvent} from 'react'
import type {Mention} from '@/chat/api'
import {nameOf} from '../../shared/extension'
import {cutAtHidden, piecesOf, wordsToSend} from './beforeSending'
import {useChat, useFacet} from './context'
import {beforeSendingFacet} from './extensionPoints'

/** With the names of characters that can't be seen, or a mark on a word that looks the same would be all there is. */
const Changed = ({words}: {words: string}) => cutAtHidden(words).map((part, i) => (i % 2 ? <b key={i}>{nameOf(part)}</b> : part))

/** What will be sent, where that isn't what was `typed`, with a mark on what differs. `cursorAt` is where someone is in what's typed: a
 *  long text shows the difference that's closest to there, because that's the one they've just brought about. */
export const Instead = ({id, typed, words, cursorAt, onSendAsTyped}: {id: string; typed: string; words: string; cursorAt: number; onSendAsTyped: (event: MouseEvent) => void}) => {
  const box = useRef<HTMLQuoteElement>(null)
  const pieces = useMemo(() => piecesOf(typed, words), [typed, words])
  const ends = pieces.flatMap(({typedTo}) => typedTo ?? [])
  const closest = ends.reduce((best, end, i) => (Math.abs(end - cursorAt) <= Math.abs(ends[best] - cursorAt) ? i : best), 0)
  useLayoutEffect(() => {
    const mark = box.current!.querySelectorAll('mark')[closest]
    if (mark) box.current!.scrollTop = mark.offsetTop + mark.offsetHeight - box.current!.clientHeight / 2
  }, [pieces, closest])
  return (
    <p className="mode instead">
      <span id={id}>Will be sent as{ends.length > 1 && `, with ${ends.length} changes`}<q ref={box}>{pieces.map((piece, i) => (piece.typedTo === null ? piece.words : <mark key={i}><Changed words={piece.words} /></mark>))}</q></span>
      <button className="chip" onMouseDown={event => event.preventDefault()} onClick={onSendAsTyped}>Send as typed</button>
    </p>
  )
}

/** Beside files, where words go as they're typed, for whoever is used to having them changed. */
export const GoesAsTyped = ({roomId, text, mentions}: {roomId: string; text: string; mentions: readonly Mention[]}) => {
  const [chat, changes, typed] = [useChat(), useFacet(beforeSendingFacet), text.trim()]
  const words = useMemo(() => (typed && changes.length ? wordsToSend(changes, {typed, mentions, roomId, threadId: chat.threads.here, isAnswer: false}) : typed), [chat, changes, typed, mentions, roomId])
  return words === typed ? null : <p className="quiet">This is sent as you typed it. Your extensions only change messages without files.</p>
}

import {useCallback, useEffect, useRef, useState, type KeyboardEvent, type RefObject} from 'react'
import {useChat, useComposers, useDraft, useFacet} from './context'
import {composerSuggestersFacet, type ComposerSuggestion} from './extensionPoints'
import {replace} from './shortcuts/place'

interface Place {
  /** The text before the cursor. */
  before: string
  /** Where in there the words begin that a suggestion takes the place of. */
  from: number
}
interface Offer extends Place {
  /** What found the word that these are for. */
  trigger: Pick<RegExp, 'exec'>
  suggestions: readonly ComposerSuggestion[]
}

export interface Cursor {
  at: number
  /** The whole text, if the cursor is there because someone typed a letter. Null after anything else: undoing, moving the cursor, pasting. */
  typed: string | null
}

/** What to offer for the text before the cursor. */
export const useSuggestions = (roomId: string, box: RefObject<HTMLTextAreaElement | null>, {at, typed}: Cursor) => {
  const chat = useChat()
  const composers = useComposers()
  const suggesters = useFacet(composerSuggestersFacet)
  const {text} = useDraft(roomId)
  const before = text.slice(0, at)
  const [offer, setOffer] = useState<Offer | null>(null)
  const [marked, setMarked] = useState(0)

  /** Not a reason to look again: after Escape, that would offer the same again. */
  const isTyped = useRef(false)
  /** The text once something in it was replaced, if somebody had typed on by then. What they typed still counts as typed. */
  const typedOn = useRef<string | null>(null)
  useEffect(() => { isTyped.current = typed === text || typedOn.current === text })

  /** Found, and about to be taken. What's taken before them moves or ends them. */
  const waiting = useRef(new Set<Place>())
  /** The text before the cursor in which a suggestion took the place of something. */
  const taken = useRef('')
  const take = useCallback(({before, from}: Place, {text: words, mention}: ComposerSuggestion) => {
    if (!box.current?.value.startsWith(before)) return
    if (mention) composers.mention(roomId, mention)
    taken.current = before
    const now = before.slice(0, from) + words
    for (const place of waiting.current) {
      if (!place.before.startsWith(before)) continue
      if (place.from < before.length) waiting.current.delete(place) // the same, found twice
      else Object.assign(place, {before: now + place.before.slice(before.length), from: place.from + now.length - before.length})
    }
    const {value, selectionStart} = box.current
    const more = Math.max(selectionStart - before.length, 0) // someone can have typed on
    typedOn.current = more && isTyped.current ? now + value.slice(before.length) : null
    const cursor = now.length + more
    // All of it, even where it starts the same: a phone's keyboard can still be writing that part, and would go on in the middle of the new one.
    replace(box.current, from, before.length, words)
    box.current.setSelectionRange(cursor, cursor)
  }, [box, composers, roomId])

  useEffect(() => {
    let stale = false
    /** The last one that has something to offer. */
    const find = async (): Promise<Offer | null> => {
      for (const {trigger, suggest} of suggesters.toReversed()) {
        const match = trigger.exec(before)
        const all = match ? await suggest(match, roomId, chat).catch(() => []) : []
        const suggestions = isTyped.current ? all : all.filter(({atOnce}) => !atOnce)
        if (stale || suggestions.length) return match && {before, from: match.index, trigger, suggestions}
      }
      return null
    }
    void find().then(found => {
      if (stale) return
      const whole = found?.suggestions.find(({atOnce}) => atOnce)
      setMarked(0)
      setOffer(whole ? null : found)
      // Not while the browser is still busy with the letter: in Safari, undo would then take back everything that was typed.
      if (!whole) return
      const place = {before: found!.before, from: found!.from}
      waiting.current.add(place)
      setTimeout(() => {
        const isWanted = waiting.current.delete(place)
        const isAfterIt = document.activeElement === box.current && box.current!.selectionStart >= place.before.length
        if (isWanted && isAfterIt) take(place, whole)
      })
    })
    return () => { stale = true }
  }, [chat, roomId, suggesters, before, box, take])

  // The keys wait for the ones that fit what's there now: which one is marked changes with them.
  const current = offer?.before === before ? offer : null
  /** Also while it looks for others: whoever taps one means that one, and it takes the place of the word as it is now. */
  const pick = (suggestion: ComposerSuggestion) => {
    if (offer && offer.trigger.exec(before)?.index === offer.from) take({...offer, before}, suggestion)
  }
  return {
    list: offer && (
      <ul className="suggestions" role="listbox" aria-label="Suggestions">
        {offer.suggestions.map((suggestion, i) => (
          // Pressing must not take the focus from the text box, or a phone's keyboard closes.
          <li key={suggestion.id} ref={i === marked ? showWhole : undefined} role="option" aria-selected={i === marked} onPointerDown={e => e.preventDefault()} onMouseDown={e => e.preventDefault()} onClick={() => pick(suggestion)}>
            {suggestion.label} {suggestion.detail && <small className="quiet">{suggestion.detail}</small>}
          </li>
        ))}
      </ul>
    ),
    /** Browsers give back what was replaced as a selection, and the next letter would write over it. */
    onUndo: ({value, selectionStart, selectionEnd}: HTMLTextAreaElement) => {
      if (selectionStart < selectionEnd && value.slice(0, selectionEnd) === taken.current) box.current!.setSelectionRange(selectionEnd, selectionEnd)
    },
    /** True when the key was for the suggestions. */
    onKey: (event: KeyboardEvent): boolean => {
      const {shiftKey, altKey, ctrlKey, metaKey} = event
      if (!offer || shiftKey || altKey || ctrlKey || metaKey) return false // with those it means something else, such as a new line
      if (!current) { // The ones on screen are about to be replaced. Sending now would send half a name.
        if (!['Enter', 'Tab', 'Escape'].includes(event.key)) return false
        event.preventDefault()
        return true
      }
      const count = current.suggestions.length
      if (event.key === 'ArrowDown') setMarked((marked + 1) % count)
      else if (event.key === 'ArrowUp') setMarked((marked + count - 1) % count)
      else if (event.key === 'Enter' || event.key === 'Tab') pick(current.suggestions[marked])
      else if (event.key === 'Escape') setOffer(null)
      else return false
      event.preventDefault()
      return true
    },
  }
}

const showWhole = (option: HTMLElement | null) => option?.scrollIntoView({block: 'nearest'})

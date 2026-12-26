import {useEffect, useState, type KeyboardEvent} from 'react'
import {useChat, useComposers, useDraft, useFacet} from './context'
import {composerSuggestersFacet, type ComposerSuggestion} from './extensionPoints'

interface Offer {
  /** The text before the cursor that these are for. */
  before: string
  from: number
  suggestions: readonly ComposerSuggestion[]
}

/** What to offer for the text before `cursor`. `moveTo` puts the cursor somewhere after a pick. */
export const useSuggestions = (roomId: string, cursor: number, moveTo: (cursor: number) => void) => {
  const chat = useChat()
  const composers = useComposers()
  const suggesters = useFacet(composerSuggestersFacet)
  const {text} = useDraft(roomId)
  const before = text.slice(0, cursor)
  const [offer, setOffer] = useState<Offer | null>(null)
  const [marked, setMarked] = useState(0)

  useEffect(() => {
    let stale = false
    /** The last one that has something to offer. */
    const find = async (): Promise<Offer | null> => {
      for (const {trigger, suggest} of suggesters.toReversed()) {
        const match = trigger.exec(before)
        const suggestions = match ? await suggest(match, roomId, chat).catch(() => []) : []
        if (stale || suggestions.length) return match && {before, from: match.index, suggestions}
      }
      return null
    }
    void find().then(found => {
      if (stale) return
      setMarked(0)
      setOffer(found)
    })
    return () => { stale = true }
  }, [chat, roomId, suggesters, before])

  // The ones for what was there before would replace the wrong text.
  const current = offer?.before === before ? offer : null
  const pick = ({text: words, mention}: ComposerSuggestion) => {
    if (!current) return
    if (mention) composers.mention(roomId, mention)
    composers.setText(roomId, text.slice(0, current.from) + words + text.slice(cursor))
    moveTo(current.from + words.length)
  }
  return {
    list: offer && (
      <ul className="suggestions" role="listbox" aria-label="Suggestions">
        {offer.suggestions.map((suggestion, i) => (
          // Pressing must not take the focus from the text box, or a phone's keyboard closes.
          <li key={suggestion.id} role="option" aria-selected={i === marked} onPointerDown={e => e.preventDefault()} onMouseDown={e => e.preventDefault()} onClick={() => pick(suggestion)}>
            {suggestion.label} {suggestion.detail && <small className="quiet">{suggestion.detail}</small>}
          </li>
        ))}
      </ul>
    ),
    /** True when the key was for the suggestions. */
    onKey: (event: KeyboardEvent): boolean => {
      if (!offer) return false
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

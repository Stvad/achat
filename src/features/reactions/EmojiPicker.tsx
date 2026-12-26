import {useEffect, useState} from 'react'
import {isComposing} from '@/app/shortcuts'
import {emojiGroups, findEmoji, type Emoji} from './emoji'

const Grid = ({emoji, onPick}: {emoji: readonly Emoji[]; onPick: (emoji: string) => void}) => (
  <div className="emoji-grid">{emoji.map(({text, name}) => <button key={text} aria-label={name} title={name} onClick={() => onPick(text)}>{text}</button>)}</div>
)

export default function EmojiPicker({frequent, byKeyboard, onPick}: {frequent: () => Promise<readonly string[]>; byKeyboard?: boolean; onPick: (emoji: string) => void}) {
  const [query, setQuery] = useState('')
  const [used, setUsed] = useState<readonly string[]>([])
  useEffect(() => {
    frequent().then(setUsed, () => {}) // The rest of the picker works without them.
  }, [frequent])
  const found = query.trim() ? findEmoji(query) : null
  return (
    <div className="emoji-picker">
      <input type="search" autoFocus={byKeyboard} value={query} onChange={e => setQuery(e.target.value)} placeholder="Search emoji" aria-label="Search emoji"
        onKeyDown={e => { if (e.key === 'Enter' && !isComposing(e.nativeEvent) && found?.length) onPick(found[0].text) }} />
      <div className="emoji-scroll">
        {found?.length === 0 && <p className="quiet pad">Nothing found.</p>}
        {found ? <Grid emoji={found} onPick={onPick} /> : (
          <>
            {used.length > 0 && <section><h3>Yours</h3><Grid emoji={used.map(text => ({text, name: text, words: ''}))} onPick={onPick} /></section>}
            {emojiGroups.map(({name, emoji}) => <section key={name}><h3>{name}</h3><Grid emoji={emoji} onPick={onPick} /></section>)}
          </>
        )}
      </div>
    </div>
  )
}

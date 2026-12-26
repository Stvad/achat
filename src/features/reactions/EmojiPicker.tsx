import {useEffect, useState} from 'react'
import {emojiGroups, findEmoji, type Emoji} from './emoji'
import {savedSkinTone, saveSkinTone, TONES, withTone} from './skinTone'

const Grid = ({emoji, tone, onPick}: {emoji: readonly Emoji[]; tone: number | null; onPick: (emoji: string) => void}) => (
  <div className="emoji-grid">
    {emoji.map(({text, name}) => {
      const toned = withTone(text, tone)
      return <button key={text} aria-label={name} title={name} onClick={() => onPick(toned)}>{toned}</button>
    })}
  </div>
)

const SAMPLE = '✋'
const Tones = ({tone, onChoose}: {tone: number | null; onChoose: (tone: number) => void}) => (
  <div className="skin-tones" role="group" aria-label="Skin tone">
    {TONES.map((name, i) => <button key={name} aria-label={name} title={name} aria-pressed={i === (tone ?? 0)} onClick={() => onChoose(i)}>{withTone(SAMPLE, i)}</button>)}
  </div>
)

export default function EmojiPicker({frequent, onPick}: {frequent: () => Promise<readonly string[]>; onPick: (emoji: string) => void}) {
  const [query, setQuery] = useState('')
  const [tone, setTone] = useState(savedSkinTone)
  const [choosing, setChoosing] = useState(false)
  const [used, setUsed] = useState<readonly string[]>([])
  useEffect(() => {
    frequent().then(setUsed, () => {}) // The rest of the picker works without them.
  }, [frequent])
  /** One that was used in several tones comes once. */
  const yours = [...new Set(used.map(text => withTone(text, tone)))].map(text => ({text, name: text, words: ''}))
  const found = query.trim() ? findEmoji(query) : null
  return (
    <div className="emoji-picker">
      <div className="emoji-top">
        <input type="search" value={query} onChange={e => setQuery(e.target.value)} placeholder="Search emoji" aria-label="Search emoji" />
        <button aria-label="Choose a skin tone" title="Choose a skin tone" aria-expanded={choosing} onClick={() => setChoosing(now => !now)}>{withTone(SAMPLE, tone)}</button>
      </div>
      {choosing && <Tones tone={tone} onChoose={chosen => {
        saveSkinTone(chosen)
        setTone(chosen)
        setChoosing(false)
      }} />}
      <div className="emoji-scroll">
        {found?.length === 0 && <p className="quiet pad">Nothing found.</p>}
        {found ? <Grid emoji={found} tone={tone} onPick={onPick} /> : (
          <>
            {yours.length > 0 && <section><h3>Yours</h3><Grid emoji={yours} tone={tone} onPick={onPick} /></section>}
            {emojiGroups.map(({name, emoji}) => <section key={name}><h3>{name}</h3><Grid emoji={emoji} tone={tone} onPick={onPick} /></section>)}
          </>
        )}
      </div>
    </div>
  )
}

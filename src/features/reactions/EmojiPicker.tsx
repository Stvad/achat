import {useEffect, useRef, useState} from 'react'
import {isComposing} from '@/app/shortcuts'
import {emojiGroups, findEmoji, type Emoji} from './emoji'
import {savedSkinTone, saveSkinTone, TONES, withTone} from './skinTone'

const Grid = ({emoji, tone, onPick}: {emoji: readonly Pick<Emoji, 'text' | 'name'>[]; tone: number | null; onPick: (emoji: string) => void}) => (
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
    {TONES.map((name, i) => <button key={name} aria-label={name} title={name} aria-pressed={i === tone} onClick={() => onChoose(i)}>{withTone(SAMPLE, i)}</button>)}
  </div>
)

export default function EmojiPicker({frequent, byKeyboard, onPick}: {frequent: () => Promise<readonly string[]>; byKeyboard?: boolean; onPick: (emoji: string) => void}) {
  const [query, setQuery] = useState('')
  const [tone, setTone] = useState(savedSkinTone)
  const [choosing, setChoosing] = useState(false)
  const toneButton = useRef<HTMLButtonElement>(null)
  const [used, setUsed] = useState<readonly string[]>([])
  useEffect(() => {
    frequent().then(setUsed, () => {}) // The rest of the picker works without them.
  }, [frequent])
  /** One that was used in several tones comes once. */
  const yours = [...new Set(used.map(text => withTone(text, tone)))].map(text => ({text, name: text}))
  const found = query.trim() ? findEmoji(query) : null
  return (
    <div className="emoji-picker">
      <div className="emoji-top">
        <input type="search" autoFocus={byKeyboard} value={query} onChange={e => setQuery(e.target.value)} placeholder="Search emoji" aria-label="Search emoji"
          onKeyDown={e => { if (e.key === 'Enter' && !isComposing(e.nativeEvent) && found?.length) onPick(withTone(found[0].text, tone)) }} />
        <button ref={toneButton} aria-label={`Skin tone: ${tone === null ? 'not chosen' : TONES[tone]}`} title="Skin tone" aria-expanded={choosing} onClick={() => setChoosing(now => !now)}>{withTone(SAMPLE, tone)}</button>
      </div>
      {choosing && <Tones tone={tone} onChoose={chosen => {
        saveSkinTone(chosen)
        setTone(chosen)
        setChoosing(false)
        toneButton.current!.focus() // the one that had it is gone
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

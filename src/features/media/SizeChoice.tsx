import {useState, type ReactNode} from 'react'
import {SettingsSection} from '@/app/SettingsSection'
import {Sheet} from '@/app/Sheet'

export interface SizeOption<Size extends string> {
  id: Size
  label: string
  about: string
}

/** One quiet line for what's about to be sent, with the sizes behind it. `words` say what each comes to. */
export const SizeChoice = <Size extends string>({title, before, options, size, disabled, onChoose}: {title: string; before: string; options: readonly {id: Size; words: string; disabled?: boolean}[]; size: Size; disabled: boolean; onChoose: (size: Size) => void}) => {
  const [above, setAbove] = useState<DOMRect | null>(null)
  const {words} = options.find(({id}) => id === size)!
  return (
    <>
      <button className="staged-option size-choice" aria-haspopup="dialog" aria-label={`${title}: ${words}`} disabled={disabled} onClick={({currentTarget}) => setAbove(currentTarget.getBoundingClientRect())}>{before}{words} ▾</button>
      {/* What's typed in there isn't for the caption. */}
      {above && <div onKeyDown={event => event.stopPropagation()}>
        <Sheet label={title} above={above} onClose={() => setAbove(null)}>{close => (
          <ul className="actions">
            {options.map(({id, words, disabled: isImpossible}) => <li key={id}><button aria-pressed={id === size} disabled={disabled || (id !== size && isImpossible)} onClick={() => {
              onChoose(id)
              close()
            }}>{words}</button></li>)}
          </ul>
        )}</Sheet>
      </div>}
    </>
  )
}

/** `save` answers whether that worked. */
export const SizeSetting = <Size extends string>({title, name, options, read, save, children}: {title: string; name: string; options: readonly SizeOption<Size>[]; read: () => Size; save: (size: Size) => boolean; children: ReactNode}) => {
  const [size, setSize] = useState(read)
  const [unsaved, setUnsaved] = useState(false)
  return (
    <SettingsSection title={title}>
      <fieldset className="notification-choices">
        <legend>Size</legend>
        {options.map(({id, label, about}) => (
          <label key={id}>
            <input type="radio" name={name} checked={size === id} onChange={() => {
              setSize(id)
              setUnsaved(!save(id))
            }} />
            <span>{label}<small className="quiet">{about}</small></span>
          </label>
        ))}
      </fieldset>
      {unsaved && <p className="error" role="alert">That couldn’t be saved on this device.</p>}
      {children}
    </SettingsSection>
  )
}

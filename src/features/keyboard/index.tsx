import {useState} from 'react'
import {backgroundFacet, settingsFacet, shortcutsFacet, type ShortcutPlace} from '@/app/extensionPoints'
import {SettingsSection} from '@/app/SettingsSection'
import {Sheet} from '@/app/Sheet'
import {showCombination, useKeysOf} from '@/app/shortcuts'
import {bullets, codeBlock, link, mark, numbers, quote, type Selected} from './formatting'
import {Jump} from './Jump'
import './keyboard.css'
import {ShortcutList} from './ShortcutList'
import {noteVisits} from './visited'

const LIST = 'Keyboard shortcuts'

const format = (id: string, label: string, keys: string, change: (selected: Selected) => Selected) => shortcutsFacet.of({
  id, label, keys, group: 'Writing', where: 'writing',
  run: ({writing}: ShortcutPlace) => writing!.change(change(writing!)),
})

const keyboards = matchMedia('(any-hover: hover)')
/** Not on a phone, which would hardly ever have a keyboard. */
const Setting = () => {
  const [open, setOpen] = useState(false)
  const keys = useKeysOf()('shortcuts')
  if (!keyboards.matches) return null
  return (
    <SettingsSection title={LIST}>
      {keys && <p>{showCombination(keys)} shows them from anywhere.</p>}
      <button className="secondary" onClick={() => setOpen(true)}>Show</button>
      {open && <Sheet label={LIST} wide onClose={() => setOpen(false)}>{() => <ShortcutList />}</Sheet>}
    </SettingsSection>
  )
}

export const keyboardFeature = [
  shortcutsFacet.of({
    id: 'jump', label: 'Go to a conversation, person or message', group: 'Getting around', keys: 'Mod+K', always: true, fixed: 'room',
    run: ({show}) => show({label: 'Go to', wide: true, Component: Jump}),
  }),
  shortcutsFacet.of({
    id: 'shortcuts', label: 'This list', group: 'Getting around', keys: ['Mod+/', 'F1'], always: true, fixed: 'room',
    run: ({show}) => show({label: LIST, wide: true, Component: ShortcutList}),
  }),
  format('bold', 'Bold', 'Mod+B', mark('**')),
  format('italic', 'Italic', 'Mod+I', mark('_')),
  format('strike', 'Struck through', 'Mod+Shift+X', mark('~~')),
  format('code', 'Code', 'Mod+Shift+C', mark('`')),
  format('code-block', 'Lines of code', 'Mod+Alt+Shift+C', codeBlock),
  format('link', 'Link', 'Mod+Shift+U', link),
  format('quote', 'Quote', 'Mod+Shift+9', quote),
  format('bullets', 'List', 'Mod+Shift+8', bullets),
  format('numbers', 'Numbered list', 'Mod+Shift+7', numbers),
  backgroundFacet.of({id: 'note-visits', start: noteVisits}),
  settingsFacet.of({id: 'shortcuts', Component: Setting}),
]

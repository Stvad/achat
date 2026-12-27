import {labelOf} from '@/app/actions'
import {useChat, useChatData} from '@/app/context'
import {SHORTCUT_GROUPS, type About} from '@/app/extensionPoints'
import {useRoute} from '@/app/route'
import {showCombination, useShortcuts, type Bound, type KeyAction} from '@/app/shortcuts'

const USUAL: Record<Exclude<About, 'person'>, typeof SHORTCUT_GROUPS[number]> = {
  app: 'Getting around', message: 'On a message', room: 'On a conversation', openRoom: 'On a conversation', writing: 'Writing',
}
const groupOf = ({group, about}: KeyAction) => group ?? USUAL[about]

interface Listed extends Bound {
  label: string
}
const Group = ({title, shortcuts}: {title: string; shortcuts: readonly Listed[]}) => shortcuts.length > 0 && (
  <section aria-label={title}>
    <h3>{title}</h3>
    <dl>
      {shortcuts.map(({action, label, combinations}) => (
        <div key={action.id}>
          <dt>{label}</dt>
          <dd>{combinations.map(combination => showCombination(combination)).map(shown => <kbd key={shown}>{shown}</kbd>)}</dd>
        </div>
      ))}
    </dl>
  </section>
)

export const ShortcutList = () => {
  const {roomId} = useRoute()
  const chat = useChat()
  const room = useChatData(c => (roomId === null ? null : c.room(roomId)), [roomId])
  /** Null for what's about the conversation on the screen while there's none. */
  const labelHere = (action: KeyAction) => action.listedAs ?? (action.about !== 'room' ? action.label : room && labelOf(action, {room, chat}))
  // They come with the ones that go first at the beginning, so the last contributed. Here it's the other way round.
  const all = useShortcuts().toReversed().flatMap(bound => {
    const label = bound.combinations.length > 0 && !bound.action.notIn?.includes('shortcuts') && labelHere(bound.action)
    return label ? [{...bound, label}] : []
  })
  const isInMenu = ({action}: Bound) => !action.notIn?.includes('menu')
  // What's fixed first, and what only keys do last.
  const rank = (bound: Bound) => (bound.action.fixed ? 0 : isInMenu(bound) ? 1 : 2)
  const shortcuts = all.toSorted((a, b) => rank(a) - rank(b))
  const keysOf = ({combinations}: Bound) => JSON.stringify(combinations)
  return (
    <div className="shortcut-list" tabIndex={0}>
      {SHORTCUT_GROUPS.map(title => {
        const group = shortcuts.filter(({action, ofRoom}) => !ofRoom && groupOf(action) === title)
        // Two can have the same keys, such as for changing a message and a caption. One of them is enough here.
        const first = group.filter((shortcut, i) => group.findLastIndex(other => keysOf(other) === keysOf(shortcut)) === i)
        return <Group key={title} title={title} shortcuts={first} />
      })}
      {/* Those can call themselves anything, so they don't stand among achat's own. */}
      <Group title="From extensions of this conversation" shortcuts={shortcuts.filter(({ofRoom}) => ofRoom)} />
    </div>
  )
}

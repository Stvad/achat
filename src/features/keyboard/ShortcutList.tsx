import {isInMenu, labelOf} from '@/app/actions'
import {useChat, useChatData} from '@/app/context'
import {keyOf, SHORTCUT_GROUPS, type About, type ActionOn} from '@/app/extensionPoints'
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
        <div key={keyOf(action)}>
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
    // An extension of the room can't take keys without anybody seeing it.
    const isListed = bound.combinations.length > 0 && (bound.ofRoom || !bound.action.notIn?.includes('shortcuts'))
    const label = isListed ? labelHere(bound.action) : null
    return label === null ? [] : [{...bound, label}]
  })
  // What's fixed first, and what only keys do last.
  const rank = ({action}: Bound) => (action.fixed ? 0 : isInMenu(action as ActionOn<About>) ? 1 : 2)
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

import {SHORTCUT_GROUPS} from '@/app/extensionPoints'
import {showCombination, useShortcuts, type Bound} from '@/app/shortcuts'

const Group = ({title, shortcuts}: {title: string; shortcuts: readonly Bound[]}) => shortcuts.length > 0 && (
  <section aria-label={title}>
    <h3>{title}</h3>
    <dl>
      {shortcuts.map(({id, label, combinations}) => (
        <div key={id}>
          <dt>{label}</dt>
          <dd>{combinations.map(combination => showCombination(combination)).map(shown => <kbd key={shown}>{shown}</kbd>)}</dd>
        </div>
      ))}
    </dl>
  </section>
)

export const ShortcutList = () => {
  // They come with the ones that go first at the beginning, so the last contributed. Here it's the other way round.
  const all = useShortcuts().filter(({combinations, listed}) => combinations.length > 0 && listed !== false).toReversed()
  const shortcuts = [...all.filter(({always}) => always), ...all.filter(({always}) => !always)]
  const keysOf = ({combinations}: Bound) => JSON.stringify(combinations)
  return (
    <div className="shortcut-list" tabIndex={0}>
      {SHORTCUT_GROUPS.map(title => {
        const group = shortcuts.filter(shortcut => !shortcut.ofRoom && shortcut.group === title)
        // Two can have the same keys, such as for changing a message and a caption. One of them is enough here.
        const first = group.filter((shortcut, i) => group.findLastIndex(other => keysOf(other) === keysOf(shortcut)) === i)
        return <Group key={title} title={title} shortcuts={first} />
      })}
      {/* Those can call themselves anything, so they don't stand among achat's own. */}
      <Group title="From extensions of this conversation" shortcuts={shortcuts.filter(({ofRoom}) => ofRoom)} />
    </div>
  )
}

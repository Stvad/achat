import type {TimelineItemView, VectorDiff} from '@/engine/generated/protocol'

/** Applies the engine's changes to a list it sent earlier, in place. */
export const applyDiffs = <T>(list: T[], diffs: readonly VectorDiff<T>[]): void => {
  for (const diff of diffs) {
    switch (diff.op) {
      case 'append': list.push(...diff.values); break
      case 'clear': list.length = 0; break
      case 'push_front': list.unshift(diff.value); break
      case 'push_back': list.push(diff.value); break
      case 'pop_front': list.shift(); break
      case 'pop_back': list.pop(); break
      case 'insert': list.splice(diff.index, 0, diff.value); break
      case 'set': list[diff.index] = diff.value; break
      case 'remove': list.splice(diff.index, 1); break
      case 'truncate': list.length = diff.length; break
      case 'reset': list.splice(0, list.length, ...diff.values); break
    }
  }
}

/** Whether the list starts over, as after a gap in syncing. */
export const startsOver = (diffs: readonly VectorDiff<unknown>[]) => diffs.some(({op}) => op === 'clear' || op === 'reset')

/** What the engine's changes bring. */
export const inDiffs = <T>(diffs: readonly VectorDiff<T>[]): T[] =>
  diffs.flatMap(diff => ('values' in diff ? diff.values : 'value' in diff ? [diff.value] : []) as T[])
/** Whether they bring a change of the room's state of this type. */
export const hasState = (diffs: readonly VectorDiff<TimelineItemView>[], type: string) =>
  inDiffs(diffs).some(({content}) => content.kind === 'state_event' && content.event_type === type)

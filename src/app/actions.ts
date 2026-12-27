import {judge, type Action, type MessagePlace} from './extensionPoints'

export const applicable = (actions: readonly Action[], at: MessagePlace): readonly Action[] => actions.filter(action => judge(() => action.applies?.(at) ?? true))

/** The one way to run an action, from a menu, a swipe or keys. Rejects with the reason if it doesn't work. What it was
 *  offered for can have changed meanwhile. */
export const runAction = async (action: Action, at: MessagePlace): Promise<void> => {
  if (!applicable([action], at).length) throw new Error('That isn’t possible any more.')
  await action.run(at)
}

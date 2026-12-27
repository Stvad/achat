import {judge, type Action, type MessagePlace, type OnMessage} from './extensionPoints'

export const doesApply = (action: Action, {message, chat}: OnMessage): boolean => judge(() => action.applies?.({message, chat}) ?? true)
export const applicable = (actions: readonly Action[], at: OnMessage): readonly Action[] => actions.filter(action => doesApply(action, at))

/** The one way to run an action, from a menu, a swipe or keys. Rejects with the reason if it doesn't work. What it was
 *  offered for can have changed meanwhile. */
export const runAction = async (action: Action, at: MessagePlace): Promise<void> => {
  if (!doesApply(action, at)) throw new Error('That isn’t possible any more.')
  await action.run(at)
}

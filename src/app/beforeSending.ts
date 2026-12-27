import type {BeforeSending} from './extensionPoints'

/** What becomes of the words in a text box when they're sent, or the same words. It's shown before: what somebody hasn't seen isn't
 *  sent in their name. `tellsEveryone` is for `@room`, which only whoever writes it may add. */
export const wordsToSend = (all: readonly BeforeSending[], typed: string, at: Parameters<BeforeSending['words']>[1], tellsEveryone: (words: string) => boolean): string => {
  const words = all.reduce((before, one) => {
    try {
      return one.words(before, at).trim() || before
    } catch (error) {
      console.warn(`“${one.id}” couldn’t change what’s sent`, error)
      return before
    }
  }, typed)
  return words !== typed && tellsEveryone(words) && !tellsEveryone(typed) ? typed : words
}

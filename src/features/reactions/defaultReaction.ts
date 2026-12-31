import {isEmoji} from './quick'
import {savedSkinTone, withTone} from './skinTone'

const KEY = 'achat.default-reaction'
/** Until somebody chooses. */
export const DEFAULT = '❤️'
const NONE = 'none'

/** What a double tap on a message reacts with, in the skin tone that's chosen now. Null if it does nothing. Only on this device, as that tone is. */
export const defaultReaction = (): string | null => {
  try {
    const saved = localStorage.getItem(KEY)
    return saved === NONE ? null : withTone(isEmoji(saved) ? saved : DEFAULT, savedSkinTone())
  } catch {
    return DEFAULT
  }
}
/** False if the device has no room for it. */
export const saveDefaultReaction = (emoji: string | null): boolean => {
  try {
    localStorage.setItem(KEY, emoji ?? NONE)
    return true
  } catch {
    return false
  }
}
export const forgetDefaultReaction = async (): Promise<void> => localStorage.removeItem(KEY)

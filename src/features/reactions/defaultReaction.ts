import {isEmoji} from './quick'
import {savedSkinTone, withTone} from './skinTone'

const KEY = 'achat.default-reaction'
const HEART = '❤️'
const NONE = 'none'

const read = () => {
  try {
    return localStorage.getItem(KEY)
  } catch {
    return null
  }
}
/** Asked for each message that's drawn. */
export const hasDefaultReaction = (): boolean => read() !== NONE
/** What a double tap on a message reacts with, in the skin tone that's chosen now. A heart until somebody chooses, and null if it's
 *  turned off. Only on this device, as that tone is. */
export const defaultReaction = (): string | null => {
  const saved = read()
  return saved === NONE ? null : withTone(isEmoji(saved) ? saved : HEART, savedSkinTone())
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

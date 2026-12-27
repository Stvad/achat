import {UNSEEN} from '../../../shared/extension'

/** A line of code ends at these too, so what follows a comment there isn't part of it. */
const ENDS_LINE = /[\r\u2028\u2029]/

/** Text cut into what can be shown as it is, and the names of characters that can't. */
export const seen = (text: string): (string | {unseen: string})[] => {
  const parts: (string | {unseen: string})[] = []
  let end = 0
  for (const {0: character, index} of text.matchAll(UNSEEN)) {
    if (index > end) parts.push(text.slice(end, index))
    parts.push({unseen: `U+${character.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}`})
    if (ENDS_LINE.test(character)) parts.push('\n')
    end = index + character.length
  }
  return end < text.length ? [...parts, text.slice(end)] : parts
}
export const countLines = (text: string) => text.split(/\r\n|[\n\r\u2028\u2029]/).length

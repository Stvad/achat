import {nameOf, UNSEEN} from '../../../shared/extension'

/** A line of code ends at these too, so what follows a comment there isn't part of it. */
const ENDS_LINE = /[\r\u2028\u2029]/

/** Text cut into what can be shown as it is, and the names of characters that can't. */
export const seen = (text: string): (string | {unseen: string})[] => {
  const parts: (string | {unseen: string})[] = []
  let end = 0
  for (const {0: character, index} of text.matchAll(UNSEEN)) {
    if (index > end) parts.push(text.slice(end, index))
    parts.push({unseen: nameOf(character)})
    if (ENDS_LINE.test(character)) parts.push('\n')
    end = index + character.length
  }
  return end < text.length ? [...parts, text.slice(end)] : parts
}
const LINES_TOGETHER = 500
/** Cut after some of its line ends. In one piece, 2 MB take WebKit a second, and each change on the page another third. */
export const inStretches = (text: string): string[] => {
  const stretches: string[] = []
  let [start, lines] = [0, 0]
  for (let end = text.indexOf('\n'); end >= 0; end = text.indexOf('\n', end + 1)) {
    if (++lines % LINES_TOGETHER) continue
    stretches.push(text.slice(start, end + 1))
    start = end + 1
  }
  return [...stretches, text.slice(start)]
}
export const countLines = (text: string) => text.split(/\r\n|[\n\r\u2028\u2029]/).length

/** How much two texts have in common at one end, by their nth character or line from there. */
export const inCommon = (most: number, isSame: (nth: number) => boolean): number => {
  let nth = 0
  while (nth < most && isSame(nth)) nth++
  return nth
}
/** Whether at least a third of some code is left after somebody changed it: whole lines wherever they are now, or what's before and after
 *  the one place that changed. */
export const isMuchLeft = (original: string, changed: string): boolean => {
  const [before, now] = [original.trim(), changed.trim()]
  const linesOf = (text: string) => text.split('\n').map(line => line.trim())
  const lengthOf = (lines: readonly string[]) => lines.reduce((sum, line) => sum + line.length, 0)
  const [lines, there] = [linesOf(before), new Set(linesOf(now))]
  if (lengthOf(lines.filter(line => there.has(line))) * 3 >= lengthOf(lines)) return true
  const shorter = Math.min(before.length, now.length)
  const atStart = inCommon(shorter, nth => before[nth] === now[nth])
  const atEnd = inCommon(shorter - atStart, nth => before.at(-1 - nth) === now.at(-1 - nth))
  return (atStart + atEnd) * 3 >= before.length
}

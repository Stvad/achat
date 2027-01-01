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
const [MOST_LINES, MOST_CHARACTERS] = [500, 10_000]
/** On a phone. Only until it has been drawn once. */
const CHARACTERS_IN_ROW = 40
export interface Stretch {
  text: string
  /** About how many rows it takes, for what isn't drawn yet. */
  rows: number
}
/** Cuts code into what's drawn together: after a line end, or in a line that's too long for that. All of them in a row are all of the code. */
export const inStretches = (code: string): readonly Stretch[] => {
  const stretches: Stretch[] = []
  let [start, lines, rows] = [0, 0, 0]
  const cut = (end: number) => {
    stretches.push({text: code.slice(start, end), rows})
    ;[start, lines, rows] = [end, 0, 0]
  }
  for (let from = 0; from < code.length;) {
    const at = code.indexOf('\n', from)
    const end = at < 0 ? code.length : at + 1
    if (end - start > MOST_CHARACTERS && from > start) cut(from)
    while (end - start > MOST_CHARACTERS) {
      const most = start + MOST_CHARACTERS
      rows = MOST_CHARACTERS / CHARACTERS_IN_ROW
      cut(/^(?:[\ud800-\udbff][\udc00-\udfff]|\r\n)$/.test(code.slice(most - 1, most + 1)) ? most - 1 : most) // never in the middle of one character
    }
    rows += Math.ceil((end - Math.max(from, start)) / CHARACTERS_IN_ROW)
    if (++lines === MOST_LINES) cut(end)
    from = end
  }
  if (start < code.length || !stretches.length) cut(code.length)
  return stretches
}
/** Keeps nothing of what it finds, because that can be a million. */
const countIn = (text: string, what: RegExp): number => {
  const finding = new RegExp(what)
  let count = 0
  while (finding.test(text)) count++
  return count
}
/** So many that can't be seen are marked at once. Each mark is a box of its own, and with 100,000 of them WebKit hangs. */
export const MOST_MARKS = 1000
/** How many characters can't be seen. */
export const countUnseen = (code: string): number => countIn(code, UNSEEN)
export const countLines = (text: string): number => 1 + countIn(text, /\r\n|[\n\r\u2028\u2029]/g)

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

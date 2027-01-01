import {nameOf, UNSEEN} from '../../../shared/extension'

/** A line of code ends at these too, so what follows a comment there isn't part of it. */
const ENDS_LINE = /[\r\u2028\u2029]/

/** `is` is the character itself, and `name` stands for it. */
export interface Unseen {
  name: string
  is: string
  endsLine: boolean
}
/** Text cut into what can be shown as it is, and characters that can't. */
export const seen = (text: string): (string | Unseen)[] => {
  const parts: (string | Unseen)[] = []
  let end = 0
  for (const {0: is, index} of text.matchAll(UNSEEN)) {
    if (index > end) parts.push(text.slice(end, index))
    parts.push({name: nameOf(is), is, endsLine: ENDS_LINE.test(is)})
    end = index + is.length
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
  /** It begins in the middle of a line, as the browser reads code. That has to be seen, or the rest of a comment could pass for code that runs. */
  goesOn: boolean
}
const isWithin = (code: string, at: number, what: RegExp) => what.test(code.slice(at - 1, at + 1))
/** Where to cut a line that's too long: not in the middle of a word, which nobody would find then, and never in the middle of a character. */
const placeIn = (code: string, start: number, most: number): number => {
  const last = start + most
  for (let at = last; at > last - most / 10; at--) if (!isWithin(code, at, /^(?:[\w$\ud800-\udbff].|\r\n)$/s)) return at
  return isWithin(code, last, /^(?:[\ud800-\udbff][\udc00-\udfff]|\r\n)$/) ? last - 1 : last
}
/** Cuts code into what's drawn together: after a line end, or in a line that's too long for that. All of them in a row are all of the code. */
export const inStretches = (code: string, most = MOST_CHARACTERS): readonly Stretch[] => {
  const stretches: Stretch[] = []
  let [start, lines, rows, goesOn] = [0, 0, 0, false]
  const cut = (end: number) => {
    stretches.push({text: code.slice(start, end), rows, goesOn})
    ;[start, lines, rows, goesOn] = [end, 0, 0, !/[\n\r\u2028\u2029]/.test(code[end - 1])]
  }
  for (let from = 0; from < code.length;) {
    const at = code.indexOf('\n', from)
    const end = at < 0 ? code.length : at + 1
    if (end - start > most && from > start) cut(from)
    while (end - start > most) {
      rows = Math.ceil(most / CHARACTERS_IN_ROW)
      cut(placeIn(code, start, most))
    }
    rows += Math.ceil((end - Math.max(from, start)) / CHARACTERS_IN_ROW)
    if (++lines === MOST_LINES) cut(end)
    from = end
  }
  if (start < code.length || !stretches.length) cut(code.length)
  return stretches
}
/** The same, with at most `MOST_MARKS` characters that can't be seen in each. */
export const inMarkedStretches = (code: string): readonly Stretch[] => inStretches(code).flatMap(stretch =>
  (countUnseen(stretch.text) <= MOST_MARKS ? [stretch] : inStretches(stretch.text, MOST_MARKS).map((part, i) => (i ? part : {...part, goesOn: stretch.goesOn}))))
/** In rows. Browsers lay out no more than 33,554,432 px, 1.7 million rows, and less fits where letters are larger. */
const MOST_IN_BOX = 500_000
/** Code with more rows than that doesn't stand on the page itself, or what comes after it would be far away, or out of reach. */
const MOST_ON_PAGE = 10_000
/** One for what stands on the page. Otherwise boxes that each scroll by themselves, all of them in a row being all of the code. */
export const inBoxes = (stretches: readonly Stretch[]): {isOnPage: boolean; boxes: readonly (readonly Stretch[])[]} => {
  const boxes: Stretch[][] = [[]]
  let [inThis, inAll] = [0, 0]
  for (const stretch of stretches) {
    if (inThis + stretch.rows > MOST_IN_BOX && inThis) {
      boxes.push([])
      inThis = 0
    }
    boxes.at(-1)!.push(stretch)
    inThis += stretch.rows
    inAll += stretch.rows
  }
  return {isOnPage: inAll <= MOST_ON_PAGE, boxes}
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

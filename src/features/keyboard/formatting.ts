/** A text box's words and what's selected in them. */
export interface Selected {
  text: string
  start: number
  end: number
}

/** Puts a mark on both sides of what's selected, or takes it away. */
export const mark = (sign: string) => ({text, start, end}: Selected): Selected => {
  const around = (from: number, to: number) => text.slice(from - sign.length, from) === sign && text.slice(to, to + sign.length) === sign
  // Not one star of the two that make it bold.
  const isMore = (from: number, to: number) => sign.length === 1 && text[from - 2] === sign && text[to + 1] === sign && text[from - 3] !== sign
  // A mark counts only right beside a word.
  const inner = text.slice(start, end)
  const [from, to] = inner.trim() ? [start + inner.length - inner.trimStart().length, end - (inner.length - inner.trimEnd().length)] : [start, end]
  if (around(from, to) && !isMore(from, to)) {
    return {text: text.slice(0, from - sign.length) + text.slice(from, to) + text.slice(to + sign.length), start: from - sign.length, end: to - sign.length}
  }
  const words = text.slice(from, to)
  if (words.length > 2 * sign.length && words.startsWith(sign) && words.endsWith(sign)) {
    return {text: text.slice(0, from) + words.slice(sign.length, -sign.length) + text.slice(to), start: from, end: to - 2 * sign.length}
  }
  return {text: text.slice(0, from) + sign + words + sign + text.slice(to), start: from + sign.length, end: to + sign.length}
}

/** Begins each of the lines with something, or takes that away if all have it (`own`). Of `others` a line has only one. */
const lines = (own: RegExp, others: RegExp, begin: (i: number) => string) => ({text, start, end}: Selected): Selected => {
  const from = text.slice(0, start).lastIndexOf('\n') + 1
  const next = text.indexOf('\n', end)
  const to = next < 0 ? text.length : next
  const before = text.slice(from, to).split('\n')
  const isOn = before.every(line => own.test(line))
  const changed = before.map((line, i) => (isOn ? '' : begin(i)) + line.replace(others, '')).join('\n')
  const cursor = Math.max(from, end + changed.length - (to - from))
  return {text: text.slice(0, from) + changed + text.slice(to), ...(start === end ? {start: cursor, end: cursor} : {start: from, end: from + changed.length})}
}
const QUOTED = /^> ?/
const ITEM = /^(?:[-*+]|\d+[.)]) /
export const quote = lines(QUOTED, QUOTED, () => '> ')
export const bullets = lines(/^[-*+] /, ITEM, () => '- ')
export const numbers = lines(/^\d+[.)] /, ITEM, i => `${i + 1}. `)

/** The words that are selected become a link, and the cursor is where its address goes. Or the other way around. */
export const link = ({text, start, end}: Selected): Selected => {
  const words = text.slice(start, end)
  const isAddress = /^https?:\/\/\S+$/.test(words)
  const [label, address] = isAddress ? ['', words] : [words, '']
  const at = isAddress || !words ? start + 1 : start + 1 + label.length + 2
  return {text: `${text.slice(0, start)}[${label}](${address})${text.slice(end)}`, start: at, end: at}
}

/** Fences have lines of their own. */
export const codeBlock = ({text, start, end}: Selected): Selected => {
  const [before, after] = [text.slice(0, start), text.slice(end)]
  const open = `${before && !before.endsWith('\n') ? '\n' : ''}\`\`\`\n`
  const close = `\n\`\`\`${after && !after.startsWith('\n') ? '\n' : ''}`
  return {text: before + open + text.slice(start, end) + close + after, start: start + open.length, end: end + open.length}
}

import type {OutgoingText} from './api'

const escape = (text: string) => text.replace(/[&<>"]/g, char => `&#${char.charCodeAt(0)};`)
const link = (href: string, label: string) => `<a href="${escape(href)}">${label}</a>`

// Marks count only around words, so 2*3*4 and snake_case_names stay as they are.
const around = (mark: string) => new RegExp(`(?<![\\p{L}\\p{N}${mark}\\\\])${mark}(?=[^\\s${mark}])(.+?)(?<=[^\\s])${mark}(?![\\p{L}\\p{N}${mark}])`, 'gsu')
const MARKS: readonly [RegExp, string][] = [
  [around('\\*\\*\\*'), '<strong><em>$1</em></strong>'], [around('\\*\\*'), '<strong>$1</strong>'], [around('__'), '<strong>$1</strong>'],
  [around('~~'), '<del>$1</del>'], [around('\\*'), '<em>$1</em>'], [around('_'), '<em>$1</em>'],
]
const marked = (text: string): string => MARKS.reduce((html, [pattern, shown]) => html.replace(pattern, shown), escape(text))

/** Takes finished pieces out of the text so nothing else is done to them, and puts them back in the end. */
const createShelf = () => {
  const pieces: string[] = []
  // From Unicode's private area, which `toOutgoing` removes from what people write.
  const put = (kind: string) => (html: string) => `${kind}${String.fromCharCode(0xE100 + pieces.push(html) - 1)}`
  // One piece can contain another, such as code in the words of a link.
  const restore = (text: string): string => text.replace(/[\uE000\uE001]([\uE100-\uF7FF])/g, (_, at: string) => restore(pieces[at.charCodeAt(0) - 0xE100]))
  return {
    put: put('\uE000'),
    /** For one that takes up lines of its own. */
    putBlock: put('\uE001'),
    restore,
  }
}

type Shelf = ReturnType<typeof createShelf>

const pattern = (text: string) => new RegExp(`${text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}])`, 'gu')

/** As a link with the address itself for words. Not to a person, which apps would show by a name. */
const spelledOut = (text: string): string => {
  const [address = ''] = /^https?:\/\/\S*[^\s.,;:!?()[\]{}<>'"’”»…*_~`]/.exec(text) ?? []
  const shown = !address || /^https?:\/\/matrix\.to\b/i.test(address) ? escape(address) : link(address, escape(address))
  return shown + escape(text.slice(address.length))
}

/** What must stay as it is: code, and addresses, which a mark or a name inside would break. */
const shelveWhole = (text: string, shelf: Shelf, isOthers = false): string => text
  .replace(/^([ \t]*)(`{3,})([\w+#-]*)[ \t]*\n([\s\S]*?)\n?^[ \t]*\2[ \t]*$/gm, (_, indent: string, _fence, language: string, code: string) => {
    const lines = code.split('\n').map(line => (line.startsWith(indent) ? line.slice(indent.length) : line.trimStart()))
    return indent + shelf.putBlock(`<pre><code${language && ` class="language-${language}"`}>${escape(lines.join('\n'))}\n</code></pre>`)
  })
  .replace(/`([^`\n]+)`/g, (_, code: string) => shelf.put(`<code>${escape(code)}</code>`))
  .replace(/\[([^\]\n]+)\]\((https?:\/\/(?:[^\s()]|\([^\s()]*\))+)\)/g, (_, label: string, href: string) => shelf.put(isOthers ? `${marked(label)} (${spelledOut(href)})` : link(href, marked(label))))
  // Not made into links here, because every client does that itself.
  .replace(/https?:\/\/\S+/g, address => shelf.put(isOthers ? spelledOut(address) : escape(address)))

const inline = (text: string): string => marked(text).replace(/\n/g, '<br>')

const paragraphs = (lines: readonly string[]): string => {
  const parts = lines.join('\n').split(/\n{2,}/).map(part => part.trim()).filter(Boolean).map(inline)
  return parts.length > 1 ? parts.map(part => `<p>${part}</p>`).join('') : parts.join('')
}

/** A block that starts at the first of these lines: its HTML, and how many lines it takes. Without HTML they're text. */
type Found = {html: string | null; length: number} | null
const isBlank = (line: string) => !line.trim()
const indentOf = (line: string) => /^\s*/.exec(line)![0].length
/** How many lines from the start fit. */
const run = (lines: readonly string[], fits: (line: string, i: number) => boolean) => {
  const end = lines.findIndex((line, i) => !fits(line, i))
  return end < 0 ? lines.length : end
}

const ITEM = /^(\s*)(?:[-*+]|(\d{1,9})[.)])\s+(.*)$/
interface Item {
  /** Null in a list without numbers. */
  number: number | null
  lines: string[]
}

const listAt = (lines: readonly string[], depth: number): Found => {
  const kindOf = (line: string) => {
    const [, indent, number] = ITEM.exec(line) ?? []
    return indent === undefined ? null : {indent: indent.length, numbered: number !== undefined}
  }
  const kind = kindOf(lines[0])
  if (!kind) return null
  const isNext = (line: string) => {
    const other = kindOf(line)
    return other?.numbered === kind.numbered && other.indent < kind.indent + 2
  }
  const isInside = (line: string) => indentOf(line) >= kind.indent + 2
  const items: Item[] = []
  // A blank line ends it, unless it goes on after that.
  const length = run(lines, (line, i) => {
    if (isBlank(line)) {
      const next = lines.slice(i).find(later => !isBlank(later))
      if (next === undefined || !(isNext(next) || isInside(next))) return false
      items.at(-1)!.lines.push('')
    } else if (isNext(line)) {
      const [, , number, text] = ITEM.exec(line)!
      items.push({number: number === undefined ? null : Number(number), lines: [text]})
    } else if (isInside(line)) items.at(-1)!.lines.push(line)
    else return false
    return true
  })
  const [{number: start}] = items
  // Numbers that don't go up by one mean something else, such as dates, and a list would change them.
  if (start !== null && items.some(({number}, i) => number !== start + i)) return {html: null, length}
  const html = items.map(({lines: [first, ...rest]}) => {
    const indent = Math.min(...rest.filter(line => !isBlank(line)).map(indentOf))
    return `<li>${blocks([first, ...rest.map(line => line.slice(indent))], depth + 1)}</li>`
  }).join('')
  return {html: start === null ? `<ul>${html}</ul>` : `<ol${start === 1 ? '' : ` start="${start}"`}>${html}</ol>`, length}
}

const quoteAt = (lines: readonly string[], depth: number): Found => {
  const length = run(lines, line => line.startsWith('>'))
  return length ? {html: `<blockquote>${blocks(lines.slice(0, length).map(line => line.replace(/^>\s?/, '')), depth + 1)}</blockquote>`, length} : null
}

const cellsOf = (line: string) => line.trim().replace(/^\||(?<!\\)\|$/g, '').split(/(?<!\\)\|/).map(cell => cell.trim().replaceAll('\\|', '|'))
const tableAt = (lines: readonly string[]): Found => {
  const [head, rule = ''] = lines
  if (!head.includes('|') || !rule.includes('|') || !cellsOf(rule).every(cell => /^:?-+:?$/.test(cell)) || cellsOf(head).length !== cellsOf(rule).length) return null
  // Also cells that the head has no column for: other writers of tables drop them, but then words go missing.
  // The spaces are for where only the words are shown, such as the list of rooms.
  const row = (line: string, tag: string) => `<tr><${tag}>${cellsOf(line).map(inline).join(` </${tag}><${tag}>`)}</${tag}></tr>`
  const length = run(lines, line => line.includes('|'))
  const rows = lines.slice(2, length).map(line => row(line, 'td')).join('')
  return {html: `<table><thead>${row(head, 'th')}</thead>${rows && `<tbody>${rows}</tbody>`}</table>`, length}
}

const headingAt = ([line]: readonly string[]): Found => {
  const [, marks, text] = /^(#{1,6})\s+(\S.*)$/.exec(line) ?? []
  return marks ? {html: `<h${marks.length}>${inline(text)}</h${marks.length}>`, length: 1} : null
}

/** Nobody nests this deep, except to make it slow. */
const DEEPEST = 12

const blocks = (lines: readonly string[], depth = 0): string => {
  const html: string[] = []
  let text: string[] = []
  const endText = () => {
    html.push(paragraphs(text))
    text = []
  }
  for (let i = 0; i < lines.length;) {
    const rest = lines.slice(i)
    const isCode = /^\s*\uE001/.test(lines[i])
    // Alone at the start or end it separates nothing, so someone means the characters.
    const isRule = /^\s{0,3}-{3,}\s*$/.test(lines[i]) && i > 0 && i < lines.length - 1
    const found = depth > DEEPEST ? null
      : isCode ? {html: lines[i].trim(), length: 1} : isRule ? {html: '<hr>', length: 1}
        : headingAt(rest) ?? listAt(rest, depth) ?? quoteAt(rest, depth) ?? tableAt(rest)
    const next = i + (found?.length ?? 1)
    if (typeof found?.html === 'string') {
      endText()
      html.push(found.html)
    } else text.push(...lines.slice(i, next))
    i = next
  }
  endText()
  return html.join('')
}

/** Everything typed is escaped, so any other tag means that something was formatted. */
const FORMATTED = /<(?!\/?p>|br>)/

/** Without the characters that the shelf uses. */
const clean = (text: string) => text.replace(/\r\n?/g, '\n').replace(/[\uE000-\uF7FF]/g, '')
const toBlocks = (text: string) => blocks(text.replace(/^(\s*\n)+|\s+$/g, '').split('\n'))

/**
 * What someone typed, in the engine's own names. `formatted` is HTML for other clients, or null when
 * it's plain text. Covers bold, italic, struck out, code, quotes, lists, links, headings, tables and
 * lines (---); anything else stays as typed. Mentions are those whose words are in the text, outside code and addresses.
 */
export const toOutgoing = ({body, mentions = []}: OutgoingText): {body: string; formatted: string | null; mentions: string[]} => {
  const shelf = createShelf()
  const typed = clean(body)
  const mentioned = new Set<string>()
  // The longest first, so “@Ann Lee” isn't taken for “@Ann”.
  const text = [...mentions].sort((a, b) => b.text.length - a.text.length).reduce((rest, mention) => rest.replace(pattern(mention.text), () => {
    mentioned.add(mention.userId)
    return shelf.put(link(`https://matrix.to/#/${encodeURIComponent(mention.userId)}`, escape(mention.text)))
  }), shelveWhole(typed, shelf))
  const html = shelf.restore(toBlocks(text))
  return {body, formatted: FORMATTED.test(html) ? html : null, mentions: [...mentioned]}
}

export const toHtml = (body: string): string | null => toOutgoing({body}).formatted

/** HTML for words that somebody else than the sender wrote. It mentions nobody, and every link shows its address. */
export const othersWordsToHtml = (text: string): string => {
  const shelf = createShelf()
  return shelf.restore(toBlocks(shelveWhole(clean(text), shelf, true)))
}

/** The same without any formatting. */
export const plainToHtml = (text: string): string =>
  text.trim().split(/\n{2,}/).map(part => `<p>${part.split(/(https?:\/\/\S+)/).map(spelledOut).join('').replace(/\n/g, '<br>')}</p>`).join('')

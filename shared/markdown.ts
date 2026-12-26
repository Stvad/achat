/** What someone typed, and the words in it that stand for people. */
interface Typed {
  body: string
  mentions?: readonly {userId: string; text: string}[]
}

const escape = (text: string) => text.replace(/[&<>"]/g, char => `&#${char.charCodeAt(0)};`)
const link = (href: string, label: string) => `<a href="${escape(href)}">${label}</a>`

// Marks count only around words, so 2*3*4 and snake_case_names stay as they are.
const around = (mark: string) => new RegExp(`(?<![\\p{L}\\p{N}${mark}\\\\])${mark}(?=[^\\s${mark}])(.{1,2000}?)(?<=[^\\s])${mark}(?![\\p{L}\\p{N}${mark}])`, 'gsu')
const MARKS: readonly [RegExp, string][] = [
  [around('\\*\\*\\*'), '<strong><em>$1</em></strong>'], [around('\\*\\*'), '<strong>$1</strong>'], [around('__'), '<strong>$1</strong>'],
  [around('~~'), '<del>$1</del>'], [around('\\*'), '<em>$1</em>'], [around('_'), '<em>$1</em>'],
]
/** Nobody marks more words than this in one paragraph, except to make it slow. */
const MOST_MARKS = 400
const marked = (text: string): string =>
  (text.match(/[*_~]+/g)?.length ?? 0) > MOST_MARKS ? escape(text) : MARKS.reduce((html, [pattern, shown]) => html.replace(pattern, shown), escape(text))

/** Takes finished pieces out of the text so nothing else is done to them, and puts them back in the end. */
const FIRST = 0xE100
const PLACES = 0xF7FF - FIRST + 1
const SHELVED = /[\uE000\uE001]([\uE100-\uF7FF])/g
const createShelf = () => {
  const pieces: string[] = []
  // From Unicode's private area, which `toOutgoing` removes from what people write.
  const put = (kind: string) => (html: string) => `${kind}${String.fromCharCode(FIRST + (pieces.push(html) - 1) % PLACES)}`
  // One piece can contain another, such as code in the words of a link.
  const restore = (text: string): string => text.replace(SHELVED, (_, at: string) => restore(pieces[at.charCodeAt(0) - FIRST]))
  return {
    put: put('\uE000'),
    /** For one that takes up lines of its own. */
    putBlock: put('\uE001'),
    restore,
    /** Then what's restored is wrong. */
    isTooFull: () => pieces.length > PLACES,
  }
}

type Shelf = ReturnType<typeof createShelf>

const pattern = (text: string) => new RegExp(`${text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}])`, 'gu')

/** What apps may show as the name of a person or a room instead: matrix.to, and in some any address like it. */
const PERMALINK = /^https?:\/\/matrix\.to\b|\/#\/(user|room|group)\//i
/** As a link with the address itself for words. */
const spelledOut = (address: string): string => (PERMALINK.test(address) ? escape(address) : link(address, escape(address)))
/** The same for one in the middle of other text, where the end of the sentence isn't part of it. */
const spelledOutIn = (text: string): string => {
  const [start = ''] = /^https?:\/\/\S*[^\s.,;:!?()[\]{}<>'"’”»…*_~`]/.exec(text) ?? []
  if (!start) return escape(text)
  const closes = text[start.length] === ')' && start.lastIndexOf('(') > start.lastIndexOf(')')
  const address = closes ? `${start})` : start
  return spelledOut(address) + escape(text.slice(address.length))
}

/** What must stay as it is: code, and addresses, which a mark or a name inside would break. Nothing that was
 *  shelved before may be in an address: put back, it would be HTML inside an attribute. */
const shelveWhole = (text: string, shelf: Shelf, isOthers = false): string => text
  .replace(/^([ \t]*)(`{3,})([\w+#-]*)[ \t]*\n([\s\S]*?)\n?^\1?\2[ \t]*$/gm, (_, indent: string, _fence, language: string, code: string) => {
    const lines = code.split('\n').map(line => (line.startsWith(indent) ? line.slice(indent.length) : line.trimStart()))
    return indent + shelf.putBlock(`<pre><code${language && ` class="language-${language}"`}>${escape(lines.join('\n'))}\n</code></pre>`)
  })
  .replace(/`([^`\n]+)`/g, (_, code: string, at: number, all: string) => {
    const isInTable = /^\s*\|/.test(all.slice(all.lastIndexOf('\n', at) + 1, at))
    return shelf.put(`<code>${escape(isInTable ? code.replaceAll('\\|', '|') : code)}</code>`)
  })
  .replace(/\[([^[\]\n]+)\]\((https?:\/\/(?:[^\s()\uE000-\uF7FF]|\([^\s()\uE000-\uF7FF]*\))+)\)/g, (_, label: string, href: string) => shelf.put(isOthers ? `${marked(label)} (${spelledOut(href)})` : link(href, marked(label))))
  // Not made into links here, because every client does that itself.
  .replace(/https?:\/\/[^\s\uE000-\uF7FF]+/g, address => shelf.put(isOthers ? spelledOutIn(address) : escape(address)))

/** Browsers drop spaces at the start of a line, and with them the shape of pasted code. */
const keepIndents = (text: string) => text.replace(/^[ \t]+/gm, spaces => '\u00A0'.repeat(spaces.replaceAll('\t', '    ').length))
const inline = (text: string): string => marked(keepIndents(text)).replace(/\n/g, '<br>')

const paragraphs = (lines: readonly string[]): string => {
  const parts = lines.join('\n').split(/\n{2,}/).map(part => part.replace(/^\n+/, '').trimEnd()).filter(Boolean).map(inline)
  return parts.length > 1 ? parts.map(part => `<p>${part}</p>`).join('') : parts.join('')
}

/** A block that starts at the first of these lines: its HTML, and how many lines it takes. Without HTML they're text. */
type Found = {html: string | null; length: number} | null
const isBlank = (line: string) => !line.trim()
const indentOf = (line: string) => /^\s*/.exec(line)![0].length
/** How many lines from the start fit. */
const run = (lines: readonly string[], fits: (line: string) => boolean) => {
  const end = lines.findIndex(line => !fits(line))
  return end < 0 ? lines.length : end
}

const ITEM = /^(\s{0,3})(?:[-*+]|(\d{1,9})[.)])\s+(.*)$/
/** `number` is null in a list without numbers. */
const itemOf = (line: string) => {
  const [, indent, number, text] = ITEM.exec(line) ?? []
  return indent === undefined ? null : {indent: indent.length, number: number === undefined ? null : Number(number), text}
}

const listAt = (lines: readonly string[], depth: number): Found => {
  const first = itemOf(lines[0])
  if (!first) return null
  const {number: start, indent} = first
  const nextItem = (line: string) => {
    const item = itemOf(line)
    return item && (item.number === null) === (start === null) && item.indent < indent + 2 ? item : null
  }
  const isInside = (line: string) => indentOf(line) >= indent + 2
  const items: {number: number | null; lines: string[]}[] = []
  let length = 0
  for (; length < lines.length; length++) {
    const line = lines[length]
    const item = nextItem(line)
    if (item) items.push({number: item.number, lines: [item.text]})
    else if (isInside(line) && !isBlank(line)) items.at(-1)!.lines.push(line)
    else {
      // A blank line ends it, unless it goes on after that.
      const next = isBlank(line) && lines.slice(length).find(later => !isBlank(later))
      const following = next && nextItem(next)
      const goesOn = following ? following.number === null || following.number === items.at(-1)!.number! + 1 : next && isInside(next)
      if (!goesOn) break
      items.at(-1)!.lines.push('')
    }
  }
  // Numbers that don't go up by one mean something else, such as dates, and a list would change them.
  if (start !== null && items.some(({number}, i) => number !== start + i)) return {html: null, length: run(lines, line => !!nextItem(line))}
  const html = items.map(({lines: [first, ...rest]}) => {
    const indent = Math.min(...rest.filter(line => !isBlank(line)).map(indentOf))
    // What follows the mark is only text, or “- > 18” would be a quote, and “- 5. 6. 2027” a list.
    return `<li>${blocks([first, ...rest.map(line => line.slice(indent))], depth + 1, 1)}</li>`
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

const codeAt = ([line]: readonly string[]): Found => (/^\s*\uE001[\uE100-\uF7FF]\s*$/.test(line) ? {html: line.trim(), length: 1} : null)

const headingAt = ([line]: readonly string[]): Found => {
  const [, marks, text] = /^(#{1,6})\s+(\S.*)$/.exec(line) ?? []
  return marks ? {html: `<h${marks.length}>${inline(text)}</h${marks.length}>`, length: 1} : null
}

/** Nobody nests this deep, except to make it slow. */
const DEEPEST = 12

/** `from`: which line is the first that can begin a block. */
const blocks = (lines: readonly string[], depth = 0, from = 0): string => {
  const html: string[] = []
  let text: string[] = []
  const endText = () => {
    html.push(paragraphs(text))
    text = []
  }
  for (let i = 0; i < lines.length;) {
    const rest = lines.slice(i)
    // Alone at the start or end it separates nothing, so someone means the characters.
    const isRule = /^\s{0,3}-{3,}\s*$/.test(lines[i]) && i > 0 && i < lines.length - 1
    const found = depth > DEEPEST || i < from ? null : isRule ? {html: '<hr>', length: 1}
      : codeAt(rest) ?? headingAt(rest) ?? listAt(rest, depth) ?? quoteAt(rest, depth) ?? tableAt(rest)
    const next = i + (found?.length ?? 1)
    if (found?.html) {
      endText()
      html.push(found.html)
    } else text.push(...lines.slice(i, next))
    i = next
  }
  endText()
  return html.join('')
}

/** The word for everyone in a room, in every app. Not the start of an address or of a longer word. */
export const EVERYONE = '@room'
const EVERYONE_WORD = /(?<![\p{L}\p{N}_@/.-])@room(?![:./-]?[\p{L}\p{N}_])/gu
/** Where it starts, in text without code. */
export const everyoneIn = (text: string): number[] => [...text.matchAll(EVERYONE_WORD)].map(({index}) => index)
/** Who quotes somebody doesn't call everyone again. A piece on the shelf is part of the word it touches. */
const callsEveryone = (text: string) => text.replace(SHELVED, 'x').split('\n').some(line => !/^\s*>/.test(line) && everyoneIn(line).length > 0)

/** Everything typed is escaped, so any other tag means that something was formatted. */
const FORMATTED = /<(?!\/?p>|br>)/

/** Without the characters that the shelf uses. */
const clean = (text: string) => text.replace(/\r\n?|[\u2028\u2029]/g, '\n').replace(/[\uE000-\uF7FF]/g, '')
const toBlocks = (text: string) => blocks(text.replace(/^(?:[^\S\n]*\n)+/, '').trimEnd().replace(/\n(?:[^\S\n]*\n){2,}/g, '\n\n').split('\n'))

/**
 * What someone typed, in the engine's own names. `formatted` is HTML for other clients, or null when
 * it's plain text. Covers bold, italic, struck out, code, quotes, lists, links, headings, tables and
 * lines (---); anything else stays as typed. Mentions are those whose words are in the text, outside code and addresses.
 * `@room` needs no picking: that word is how other apps show it too, so a draft or an edit keeps it by itself.
 */
export const toOutgoing = ({body, mentions = []}: Typed): {body: string; formatted: string | null; mentions: string[]; mentions_room: boolean} => {
  const shelf = createShelf()
  const typed = clean(body)
  const mentioned = new Set<string>()
  // The longest first, so “@Ann Lee” isn't taken for “@Ann”.
  const text = [...mentions].sort((a, b) => b.text.length - a.text.length).reduce((rest, mention) => rest.replace(pattern(mention.text), () => {
    mentioned.add(mention.userId)
    return shelf.put(link(`https://matrix.to/#/${encodeURIComponent(mention.userId)}`, escape(mention.text)))
  }), shelveWhole(typed, shelf))
  const html = shelf.restore(toBlocks(text))
  return {body, formatted: FORMATTED.test(html) && !shelf.isTooFull() ? html : null, mentions: [...mentioned], mentions_room: callsEveryone(text)}
}

export const toHtml = (body: string): string | null => toOutgoing({body}).formatted

/** HTML for words that somebody else than the sender wrote. It mentions nobody, and every link shows its address. */
export const othersWordsToHtml = (text: string): string => {
  const shelf = createShelf()
  const html = shelf.restore(toBlocks(shelveWhole(clean(text), shelf, true)))
  return shelf.isTooFull() ? plainToHtml(text) : html
}

/** The same without any formatting. */
export const plainToHtml = (text: string): string =>
  text.trim().split(/\n{2,}/).map(part => `<p>${part.split(/(https?:\/\/\S+)/).map(spelledOutIn).join('').replace(/\n/g, '<br>')}</p>`).join('')

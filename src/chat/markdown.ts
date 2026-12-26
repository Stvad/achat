import type {OutgoingText} from './api'

const escape = (text: string) => text.replace(/[&<>"]/g, char => `&#${char.charCodeAt(0)};`)
const link = (href: string, label: string) => `<a href="${escape(href)}">${label}</a>`

// Marks count only around words, so 2*3*4 and snake_case_names stay as they are.
const around = (mark: string) => new RegExp(`(?<![\\p{L}\\p{N}${mark}\\\\])${mark}(?=[^\\s${mark}])(.+?)(?<=[^\\s])${mark}(?![\\p{L}\\p{N}${mark}])`, 'gsu')
const MARKS: readonly [RegExp, string][] = [
  [around('\\*\\*'), 'strong'], [around('__'), 'strong'], [around('~~'), 'del'], [around('\\*'), 'em'], [around('_'), 'em'],
]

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

/** What must stay as it is: code, and addresses, which a mark or a name inside would break. */
const shelveWhole = (text: string, shelf: Shelf): string => text
  .replace(/^```([\w-]*)[^\S\n]*\n([\s\S]*?)\n?^```[^\S\n]*$\n?/gm, (_, language: string, code: string) =>
    `${shelf.putBlock(`<pre><code${language && ` class="language-${language}"`}>${escape(code)}\n</code></pre>`)}\n`)
  .replace(/`([^`\n]+)`/g, (_, code: string) => shelf.put(`<code>${escape(code)}</code>`))
  .replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g, (_, label: string, href: string) => shelf.put(link(href, escape(label))))
  // Not made into links here, because every client does that itself.
  .replace(/https?:\/\/\S+/g, address => shelf.put(escape(address)))

const inline = (text: string): string =>
  MARKS.reduce((html, [pattern, tag]) => html.replace(pattern, `<${tag}>$1</${tag}>`), escape(text)).replace(/\n/g, '<br>')

const ITEM = /^\s{0,3}(?:([-*+])|(\d{1,9})[.)])\s+(.*)$/
const kindOf = (line: string) => (line.startsWith('\uE001') ? 'code' : /^>\s?/.test(line) ? 'quote' : ITEM.exec(line)?.[1] ? 'ul' : ITEM.exec(line)?.[2] ? 'ol' : 'text')

interface Block {
  kind: ReturnType<typeof kindOf>
  lines: string[]
}

const blocksOf = (text: string): Block[] => {
  const numbers = (line: string) => Number(ITEM.exec(line)?.[2])
  /** Puts neighbours of one kind together. */
  const group = (parts: readonly Block[]): Block[] => {
    const blocks: Block[] = []
    for (const {kind, lines} of parts) {
      const last = blocks.at(-1)
      if (last?.kind === kind) last.lines.push(...lines)
      else blocks.push({kind, lines: [...lines]})
    }
    return blocks
  }
  return group(group(text.split('\n').map(line => ({kind: kindOf(line), lines: [line]}))).map(({kind, lines}) => {
    // Numbers that don't go up by one mean something else, such as dates, and a list would change them.
    const counts = lines.every((line, i) => numbers(line) === numbers(lines[0]) + i)
    return {kind: kind === 'ol' && !counts ? 'text' : kind, lines}
  }))
}

const paragraphs = (lines: readonly string[]): string => {
  const parts = lines.join('\n').split(/\n{2,}/).map(part => part.replace(/^\n+|\n+$/g, '')).filter(Boolean).map(inline)
  return parts.length > 1 ? parts.map(part => `<p>${part}</p>`).join('') : parts.join('')
}

const blocks = (text: string): string => blocksOf(text).map(({kind, lines}) => {
  const items = () => lines.map(line => `<li>${inline(ITEM.exec(line)![3])}</li>`).join('')
  switch (kind) {
    case 'code': return lines.join('')
    case 'quote': return `<blockquote>${blocks(lines.map(line => line.replace(/^>\s?/, '')).join('\n'))}</blockquote>`
    case 'ul': return `<ul>${items()}</ul>`
    case 'ol': {
      const start = Number(ITEM.exec(lines[0])![2])
      return `<ol${start === 1 ? '' : ` start="${start}"`}>${items()}</ol>`
    }
    default: return paragraphs(lines)
  }
}).join('')

/** What plain text with empty lines comes out as. */
const plain = (typed: string) => {
  const parts = typed.trim().split(/\n{2,}/).map(part => escape(part).replace(/\n/g, '<br>'))
  return parts.length > 1 ? parts.map(part => `<p>${part}</p>`).join('') : parts[0]
}

/**
 * What someone typed, in the engine's own names. `formatted` is HTML for other clients, or null when
 * it's plain text. Covers bold, italic, struck out, code, quotes, lists and links; anything else
 * stays as typed. Mentions are those whose words are in the text, outside code and addresses.
 */
export const toOutgoing = ({body, mentions = []}: OutgoingText): {body: string; formatted: string | null; mentions: string[]} => {
  const shelf = createShelf()
  const typed = body.replace(/\r\n?/g, '\n').replace(/[\uE000-\uF7FF]/g, '')
  const mentioned = new Set<string>()
  // The longest first, so “@Ann Lee” isn't taken for “@Ann”.
  const text = [...mentions].sort((a, b) => b.text.length - a.text.length).reduce((rest, mention) => rest.replace(pattern(mention.text), () => {
    mentioned.add(mention.userId)
    return shelf.put(link(`https://matrix.to/#/${encodeURIComponent(mention.userId)}`, escape(mention.text)))
  }), shelveWhole(typed, shelf))
  const html = shelf.restore(blocks(text.trim()))
  return {body, formatted: html === plain(typed) ? null : html, mentions: [...mentioned]}
}

export const toHtml = (body: string): string | null => toOutgoing({body}).formatted

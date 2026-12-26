import type {Mention, OutgoingText} from './api'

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
  // From Unicode's private area, which `toHtml` removes from what people write.
  const put = (kind: string) => (html: string) => `${kind}${String.fromCharCode(0xE100 + pieces.push(html) - 1)}`
  return {
    put: put('\uE000'),
    /** For one that takes up lines of its own. */
    putBlock: put('\uE001'),
    restore: (text: string): string => text.replace(/[\uE000\uE001]([\uE100-\uF7FF])/g, (_, at: string) => pieces[at.charCodeAt(0) - 0xE100]),
  }
}

const inline = (text: string, shelf: ReturnType<typeof createShelf>): string => {
  const safe = escape(text
    .replace(/`([^`\n]+)`/g, (_, code: string) => shelf.put(`<code>${escape(code)}</code>`))
    .replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g, (_, label: string, href: string) => shelf.put(link(href, escape(label))))
    // Kept whole, so a mark inside an address doesn't break it. Every client makes these links itself.
    .replace(/https?:\/\/\S+/g, address => shelf.put(escape(address))))
  return MARKS.reduce((html, [pattern, tag]) => html.replace(pattern, `<${tag}>$1</${tag}>`), safe).replace(/\n/g, '<br>')
}

const ITEM = /^\s{0,3}(?:([-*+])|(\d{1,9})[.)])\s+(.*)$/
const kindOf = (line: string) => (line.startsWith('\uE001') ? 'code' : /^>\s?/.test(line) ? 'quote' : ITEM.exec(line)?.[1] ? 'ul' : ITEM.exec(line)?.[2] ? 'ol' : 'text')

const blocks = (text: string, shelf: ReturnType<typeof createShelf>): string => {
  const html: string[] = []
  const lines = text.split('\n')
  for (let at = 0; at < lines.length;) {
    const kind = kindOf(lines[at])
    const from = at
    while (at < lines.length && kindOf(lines[at]) === kind) at++
    const block = lines.slice(from, at)
    if (kind === 'quote') html.push(`<blockquote>${blocks(block.map(line => line.replace(/^>\s?/, '')).join('\n'), shelf)}</blockquote>`)
    else if (kind === 'code') html.push(...block)
    else if (kind === 'text') html.push(...block.join('\n').split(/\n{2,}/).map(part => part.replace(/^\n+|\n+$/g, '')).filter(Boolean).map(part => inline(part, shelf)).map((part, _, all) => (all.length > 1 ? `<p>${part}</p>` : part)))
    else {
      const start = Number(ITEM.exec(block[0])![2] ?? 1)
      html.push(`<${kind}${start === 1 ? '' : ` start="${start}"`}>${block.map(line => `<li>${inline(ITEM.exec(line)![3], shelf)}</li>`).join('')}</${kind}>`)
    }
  }
  return html.join('')
}

const pattern = (text: string) => new RegExp(`${text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}])`, 'gu')

/** The mentions whose words are still in the text, the longest first so “@Ann Lee” isn't taken for “@Ann”. */
export const mentionsIn = (body: string, mentions: readonly Mention[]): Mention[] => {
  const byText = new Map(mentions.map(mention => [mention.text, mention]))
  return [...byText.values()].filter(({text}) => pattern(text).test(body)).sort((a, b) => b.text.length - a.text.length)
}

/** What someone typed as HTML for other clients. Null when it's plain text. Covers bold, italic,
 *  struck out, code, quotes, lists and links; anything else stays as typed. */
export const toHtml = (body: string, mentions: readonly Mention[] = []): string | null => {
  const shelf = createShelf()
  const typed = body.replace(/\r\n?/g, '\n').replace(/[\uE000-\uF7FF]/g, '')
  const withCode = typed.replace(/^```([\w-]*)[^\S\n]*\n([\s\S]*?)\n?^```[^\S\n]*$\n?/gm, (_, language: string, code: string) =>
    `${shelf.putBlock(`<pre><code${language && ` class="language-${language}"`}>${escape(code)}\n</code></pre>`)}\n`)
  const withMentions = mentionsIn(body, mentions).reduce((text, mention) =>
    text.replace(pattern(mention.text), () => shelf.put(link(`https://matrix.to/#/${encodeURIComponent(mention.userId)}`, escape(mention.text)))), withCode)
  const html = shelf.restore(shelf.restore(blocks(withMentions.trim(), shelf)))
  return html === plain(typed) ? null : html
}

/** What plain text with empty lines comes out as. */
const plain = (typed: string) => {
  const parts = typed.trim().split(/\n{2,}/).map(part => escape(part).replace(/\n/g, '<br>'))
  return parts.length > 1 ? parts.map(part => `<p>${part}</p>`).join('') : parts[0]
}

/** The engine's own names for what a text becomes. */
export const toOutgoing = ({body, mentions = []}: OutgoingText) =>
  ({body, formatted: toHtml(body, mentions), mentions: mentionsIn(body, mentions).map(({userId}) => userId)})

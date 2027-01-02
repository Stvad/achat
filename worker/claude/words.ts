// How Claude's messages carry their words: as text, and formatted for apps that show that.
import {beginningOf} from '../../shared/extension'
import {othersWordsToHtml, plainToHtml} from '../../shared/markdown'
import {MOST_SAID} from '../../shared/workshop'
import type {Fields} from './matrix'

const MARK = '│ '
/** Homeservers refuse an event of more than 65,536 bytes. This leaves room for what else is in it. */
const MOST_BYTES = 58_000
/** What a session says has to fit even without formatting, with our own words around it. */
const MOST_BYTES_SAID = 50_000

export const bytesOf = (value: unknown): number => new TextEncoder().encode(JSON.stringify(value)).length

/** Without what nobody sees but programs may go by. The last are those that `markdown.ts` removes. */
const visible = (text: string) =>
  text.replace(/[\u2028\u2029]/g, '\n').replace(/[^\P{Cc}\n]|[\u200e\u200f\u202a-\u202e\u2066-\u2069\ue000-\uf7ff]/gu, '')

/** Marks every line as somebody else's words. The session wrote them, and may have been talked into anything. */
export const quote = (text: string): string => visible(text).replace(/\n\s*\n/g, '\n\n').trim().replace(/^/gm, MARK)

/** What's left without the lines that `quote` marked: only our own words. */
export const withoutQuotes = (text: string): string => text.split('\n').filter(line => !line.startsWith(MARK)).join('\n')

/** Only the lines that `quote` marked. */
export const quotedIn = (text: string): string => text.split('\n').filter(line => line.startsWith(MARK)).join('\n')

/** Not part of a sentence, though it can come after its end. */
const AFTERWARDS = /[*_!)\s\p{Extended_Pictographic}\p{Emoji_Modifier}\p{Regional_Indicator}\p{Variation_Selector}\p{Join_Control}]/u
/** Whether Markdown ends by asking something: with a question mark after its last sentence. One in a quotation, in
 *  quotation marks or in code isn't asked by whoever wrote it. */
export const endsInQuestion = (text: string): boolean => {
  const last = text.trimEnd().split(/\n[ \t]*\n/).at(-1)!
  const isQuoted = last.split('\n').some(line => /^[\s\d.)*+-]*>/.test(line)) // what's below such a line counts as quoted, too
  return !isQuoted && ['?', '？', '؟'].includes([...last].findLast(char => !AFTERWARDS.test(char)) ?? '')
}

const FENCE = /^([ \t]*`{3,})([\w+#-]*)[ \t]*$/gm
/** Names that say nothing but a language, so formatting may hide them. achat colours code by them. */
export const LANGUAGES: ReadonlySet<string> = new Set([
  'bash', 'c', 'c#', 'c++', 'cjs', 'console', 'cpp', 'cs', 'csharp', 'css', 'cts', 'diff', 'docker', 'dockerfile', 'go', 'graphql', 'html', 'ini', 'java', 'javascript', 'js', 'json', 'jsonc', 'jsx', 'kotlin', 'kt', 'lua', 'makefile', 'markdown', 'md', 'mjs', 'mts',
  'patch', 'perl', 'php', 'plaintext', 'powershell', 'py', 'python', 'r', 'rb', 'ruby', 'rs', 'rust', 'scss', 'sh', 'shell', 'sql', 'svg', 'swift', 'text', 'toml', 'ts', 'tsx', 'txt', 'typescript', 'xml', 'yaml', 'yml', 'zsh',
])

/** Somebody else's Markdown, so that it reads the same with and without formatting. Formatting hides the language of a block
 *  of code, so it becomes the first line of it, unless it's one of `kept`. And a block that was cut off ends here. */
export const readable = (words: string, kept: ReadonlySet<string> = new Set()): string => {
  const text = visible(words) // or a character that goes later would keep a language from being recognized
  return text.replace(FENCE, (whole, fence: string, language: string) => (!language ? fence : kept.has(language.toLowerCase()) ? whole : `${fence}\n${language}`)) + ((text.match(FENCE)?.length ?? 0) % 2 ? '\n```' : '')
}

/** As much of a session's words as a message can carry, made `readable`, which can make them longer. They keep `LANGUAGES`,
 *  which the words that somebody approves a pull request by don't: those hide nothing at all. */
export const withinMessage = (words: string): string => {
  const upTo = (most: number): string => {
    const beginning = beginningOf(words, most)
    const text = readable(beginning.length < words.length ? `${beginning}…` : words, LANGUAGES)
    return bytesOf(quote(text)) > MOST_BYTES_SAID ? upTo(Math.floor(most * 0.9)) : text
  }
  return upTo(MOST_SAID)
}

/** The content of a message that says this. What `quote` marked is read as Markdown, inside a quotation
 *  that it can't get out of. Everything else is shown as it is: some of it, such as the start of a message
 *  that got lost, has somebody else's words in it, too. Without formatting if both don't fit, because every app needs the text.
 *  `taken`: bytes that the message needs for something else. */
export const inWords = (body: string, taken = 0): Fields => {
  const parts: {quoted: boolean; lines: string[]}[] = []
  for (const line of body.split('\n')) {
    const quoted = line.startsWith(MARK)
    if (parts.at(-1)?.quoted !== quoted) parts.push({quoted, lines: []})
    parts.at(-1)!.lines.push(quoted ? line.slice(MARK.length) : line)
  }
  if (!parts.some(({quoted}) => quoted)) return {body}
  const html = parts.map(({quoted, lines}) => ({quoted, text: lines.join('\n')})).filter(({text}) => text.trim())
    .map(({quoted, text}) => (quoted ? `<blockquote>${othersWordsToHtml(text)}</blockquote>` : plainToHtml(text))).join('')
  const content = {body, format: 'org.matrix.custom.html', formatted_body: html}
  return bytesOf(content) + taken > MOST_BYTES ? {body} : content
}

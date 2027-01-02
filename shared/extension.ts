// The code of an extension in a message. achat shows a button for it, and the Worker says who is behind it.
import {BLOCK_OF_CODE} from './markdown'

/** What can't be seen, or changes the order or look of what's around it. Line ends, tabs and spaces do what they seem to. */
export const UNSEEN = /(?![\n\t ]|\r\n)[\p{C}\p{M}\p{Z}\p{Default_Ignorable_Code_Point}\u2800\u{1D159}\u{13441}]/gu

/** For a character that can't be seen. */
export const nameOf = (character: string): string => `U+${character.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}`

/** The mark that Claude puts before each line of what isn't its own (worker/claude/words.ts), and Markdown's. */
const QUOTED = /^(?:│|>) ?/
const FENCE = /^([ \t]*)(`{3,}|~{3,})/
/** The language of a block, which Claude's messages have as its first line if it isn't beside the marks (`readable` in worker/claude/words.ts). */
const LANGUAGE = /^[\w+#-]+$/
/** A message can be cut off on its way without a sign of it. */
const END = /^\s*\/\/ ?End\.?\s*$/i
/** The same in any quotation. */
const ENDS = /^((?:│|>)?\s*\/\/ ?End\.?)\s*$/gim

/** All that are in the text of a message: each in a block of code, from its name to a last line “// End”. */
export const extensionsIn = (text: string): string[] => {
  if (!text.includes('@name')) return []
  const found: string[] = []
  let block: {quoted: string; indent: string; fence: string; isNamed: boolean; lines: string[]} | null = null
  for (const whole of text.split(/\r?\n/)) {
    if (block && !whole.startsWith(block.quoted.trimEnd())) block = null // the quotation has ended
    // Only the quoting that the block began in: the code can have such marks of its own.
    const quoted: string = block ? block.quoted : QUOTED.exec(whole)?.[0] ?? ''
    const line = whole.slice(whole.startsWith(quoted) ? quoted.length : quoted.trimEnd().length)
    const [, indent, fence] = FENCE.exec(line) ?? []
    if (!block) {
      if (fence) block = {quoted, indent, fence, isNamed: line.trim() !== fence, lines: []}
    } else if (fence?.startsWith(block.fence) && line.trim() === fence) {
      const code = block.lines.slice(!block.isNamed && LANGUAGE.test(block.lines[0] ?? '') ? 1 : 0).join('\n').trimEnd()
      if (END.test(code.slice(code.lastIndexOf('\n') + 1)) && readClaims(code).name !== null) found.push(`${code}\n`)
      block = null
    } else block.lines.push(line.startsWith(block.indent) ? line.slice(block.indent.length) : line.trimStart())
  }
  return found
}

/** With an end for a block of code that somebody began and didn't end, or what follows would be in it, and the code's own marks end it. */
const closed = (text: string): string => {
  const [, marks] = /^([ \t]*`{3,})[\w+#-]*[ \t]*$/m.exec(text.replace(BLOCK_OF_CODE, '')) ?? []
  return marks ? `${text.trimEnd()}\n${marks}\n\n` : text
}

/** The other way round: a message with this one in it, which says nothing else. Null if it has no name, because nobody could turn it on then.
 *  `before` is what comes before it. */
export const messageWith = (source: string, before = ''): string | null => {
  if (readClaims(source).name === null) return null
  const code = source.trimEnd()
  const whole = END.test(code.slice(code.lastIndexOf('\n') + 1)) ? code : `${code}\n// End`
  // Longer than all of them in any line, wherever in there: what's between them can go on the way (`clean` in markdown.ts).
  const fence = '`'.repeat(code.split('\n').reduce((most, line) => Math.max(most, line.split('`').length), 3)) // long code has more lines than a call can have arguments
  return `${closed(before)}An extension for achat:\n\n${fence}\n${whole}\n${fence}`
}

/** Code without what sending may add to it: one that was sent may have got its last line only then (`messageWith`). */
export const asBeforeSending = (source: string): string => source.trimEnd().replace(/\n[^\n]*$/, last => (END.test(last) ? '' : last)).trimEnd()
export const isSameCode = (one: string, other: string): boolean => asBeforeSending(one) === asBeforeSending(other)

type From = Readonly<{id: string; isSure: boolean}> | null
/** Whether a new version is surely from whom the one before is surely from. Anybody can give theirs the same name. */
export const isFromSame = <It extends From>(before: It, now: It): boolean => !!before && !!now && before.isSure && now.isSure && before.id === now.id

/** What pictures of a version are to the next one, if that comes without any. */
export const asEarlier = <Picture extends object>(pictures: readonly Picture[]) => pictures.map(picture => ({...picture, isEarlier: true as const}))

/** The same text, but whatever is in it, achat offers nobody to turn it on. For code that isn't an answer to them. */
export const notToTurnOn = (text: string): string => (extensionsIn(text).length ? text.replace(ENDS, '$1 of what’s only shown here') : text)

/** What a message says itself besides what it quotes. Null if it quotes nothing, or that's all. */
export const besidesQuotes = (text: string): string | null => {
  const lines = text.split(/\r?\n/)
  return lines.some(line => QUOTED.test(line)) ? lines.filter(line => !QUOTED.test(line)).join('\n').trim() || null : null
}

/** Its first characters, none of them in half: the engine can't save that. */
export const beginningOf = (text: string, most: number): string => [...text.slice(0, 2 * most)].slice(0, most).join('')

const LONGEST = {name: 60, description: 300}

/** What an extension says about itself in the comment it begins with, as in extensions/github-issues.js. Written by its author, who can claim anything. */
export const readClaims = (source: string): {name: string | null; description: string | null} => {
  const comment = /^\s*\/\*\*?([^]*?)\*\//.exec(source)?.[1] ?? ''
  const claim = (tag: keyof typeof LONGEST) => {
    const text = new RegExp(`^[ \\t*]*@${tag}[ \\t]+(.{1,10000})`, 'm').exec(comment)?.[1].replace(UNSEEN, '').trim() ?? ''
    const beginning = beginningOf(text, LONGEST[tag])
    return beginning === text ? text || null : `${beginning}…`
  }
  return {name: claim('name'), description: claim('description')}
}

/** The same for all that count as one name. */
export const keyOfName = (name: string): string => name.normalize('NFC').toLocaleLowerCase('en')
/** Whether two are the same extension, in whichever version. Anybody can choose any name, so it decides where a version is shown and what it's compared with, and
 *  never what runs. One without a name is never the same as another. */
export const isSameName = (one: string | null, other: string | null): boolean => !!one && !!other && keyOfName(one) === keyOfName(other)

/** What a version says of itself and the one before (`ExtensionAbout`). */
interface Followed {
  version: string
  after: string | null
  afterId: string | null
}
/** The version that this one took the place of. The hashes say so: the server can name an older version again, and any message for any id. Null if there's
 *  none, or if it's surely another one that the message has now. */
export const versionBefore = async <About extends Followed>(read: (eventId: string) => Promise<About>, {after, afterId}: Pick<Followed, 'after' | 'afterId'>): Promise<About | null> => {
  if (after === null || afterId === null) return null
  const before = await read(afterId)
  return before.version === after ? before : null
}

/** What can't be seen, or changes the order or look of what's around it. Line ends, tabs and spaces do what they seem to. */
const UNSEEN = /(?![\n\t ]|\r\n)[\p{C}\p{M}\p{Z}\p{Default_Ignorable_Code_Point}\u2800\u{1D159}\u{13441}]/gu
/** A line of code ends at these too, so what follows a comment there isn't part of it. */
const ENDS_LINE = /[\r\u2028\u2029]/

/** Text cut into what can be shown as it is, and the names of characters that can't. */
export const seen = (text: string): (string | {unseen: string})[] => {
  const parts: (string | {unseen: string})[] = []
  let end = 0
  for (const {0: character, index} of text.matchAll(UNSEEN)) {
    if (index > end) parts.push(text.slice(end, index))
    parts.push({unseen: `U+${character.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}`})
    if (ENDS_LINE.test(character)) parts.push('\n')
    end = index + character.length
  }
  return end < text.length ? [...parts, text.slice(end)] : parts
}
export const countLines = (text: string) => text.split(/\r\n|[\n\r\u2028\u2029]/).length

/** The mark that Claude puts before each line of what isn't its own (worker/claude/words.ts), and Markdown's. */
const QUOTED = /^(?:│|>) ?/gm
const BLOCK = /^```[^\n`]*\n([^]*?)\n```[ \t]*$/gm

/** The code of an extension in the text of a message, in a block that begins as extensions do. */
export const findExtension = (text: string): string | null => {
  if (!text.includes('```')) return null
  for (const [, code] of text.replace(QUOTED, '').matchAll(BLOCK)) if (readClaims(code).name !== null) return `${code}\n`
  return null
}

const LONGEST = {name: 60, description: 300}

/** What an extension says about itself in the comment it begins with, as in extensions/github-issues.js. Written by its author, who can claim anything. */
export const readClaims = (source: string): {name: string | null; description: string | null} => {
  const comment = /^\s*\/\*\*?([^]*?)\*\//.exec(source)?.[1] ?? ''
  const claim = (tag: keyof typeof LONGEST) => {
    const text = new RegExp(`^[ \\t*]*@${tag}[ \\t]+(.+)$`, 'm').exec(comment)?.[1].replace(UNSEEN, '').trim() ?? ''
    return text.length > LONGEST[tag] ? `${text.slice(0, LONGEST[tag])}…` : text || null
  }
  return {name: claim('name'), description: claim('description')}
}

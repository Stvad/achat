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
const QUOTED = /^(?:│|>) ?/
const FENCE = /^([ \t]*)(`{3,}|~{3,})/
/** The language of a block, which Claude's messages have as its first line (`readable` in worker/claude/words.ts). */
const LANGUAGE = /^[\w+#-]+$/
/** A message can be cut off on its way without a sign of it. */
const END = /^\s*\/\/ ?End\.?\s*$/i

/** The code of an extension in the text of a message: in a block of code, from its name to a last line “// End”. */
export const findExtension = (text: string): string | null => {
  if (!text.includes('@name')) return null
  let block: {indent: string; fence: string; lines: string[]} | null = null
  for (const quoted of text.split(/\r?\n/)) {
    const line = quoted.replace(QUOTED, '')
    const [, indent, fence] = FENCE.exec(line) ?? []
    if (!block) {
      if (fence) block = {indent, fence, lines: []}
    } else if (fence?.startsWith(block.fence) && line.trim() === fence) {
      const code = block.lines.slice(LANGUAGE.test(block.lines[0] ?? '') ? 1 : 0).join('\n').trimEnd()
      if (END.test(code.slice(code.lastIndexOf('\n') + 1)) && readClaims(code).name !== null) return `${code}\n`
      block = null
    } else block.lines.push(line.startsWith(block.indent) ? line.slice(block.indent.length) : line.trimStart())
  }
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

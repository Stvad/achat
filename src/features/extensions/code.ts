/** What can't be seen, or changes the order or look of what's around it. Line ends, tabs and spaces do what they seem to. */
const UNSEEN = /(?![\n\t ])[\p{C}\p{M}\p{Z}\p{Default_Ignorable_Code_Point}\u2800]/gu

/** Text cut into what can be shown as it is, and the names of characters that can't. */
export const seen = (text: string): (string | {unseen: string})[] => {
  const parts: (string | {unseen: string})[] = []
  let end = 0
  for (const {0: character, index} of text.matchAll(UNSEEN)) {
    if (index > end) parts.push(text.slice(end, index))
    parts.push({unseen: `U+${character.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}`})
    end = index + character.length
  }
  return end < text.length ? [...parts, text.slice(end)] : parts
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

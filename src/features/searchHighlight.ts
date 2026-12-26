export interface Part {
  text: string
  matches: boolean
}

const AROUND = 40
const escape = (word: string) => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** Cuts a message around its first match and splits it where the matches are. */
export const markMatches = (body: string, words: readonly string[]): Part[] => {
  const text = body.replace(/\s+/g, ' ').trim()
  if (!words.length) return [{text, matches: false}]
  // Longest first, so that “lakeside” is marked whole when “lake” matched too.
  const pattern = new RegExp(`(${[...words].sort((a, b) => b.length - a.length).map(escape).join('|')})`, 'giu')
  const first = text.search(pattern)
  const start = first > AROUND ? text.lastIndexOf(' ', first - AROUND / 2) + 1 : 0
  const parts = text.slice(start).split(pattern).flatMap((part, i) => (part ? [{text: part, matches: i % 2 === 1}] : []))
  return start ? [{text: '…', matches: false}, ...parts] : parts
}

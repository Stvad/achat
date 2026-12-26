export interface Part {
  text: string
  matches: boolean
}

const AROUND = 40
const escape = (word: string) => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** At a space if there's one near, else between two characters: Chinese and Japanese have no spaces. */
const startNear = (text: string, wanted: number) => {
  const space = text.lastIndexOf(' ', wanted)
  if (space >= wanted - AROUND) return space + 1
  const splitsCharacter = /[\uDC00-\uDFFF]/.test(text[wanted])
  return splitsCharacter ? wanted + 1 : wanted
}

/** Cuts a message around its first match and splits it where the matches are. */
export const markMatches = (body: string, words: readonly string[]): Part[] => {
  const text = body.replace(/\s+/g, ' ').trim()
  if (!words.length) return [{text, matches: false}]
  // Longest first, so that “lakeside” is marked whole when “lake” matched too.
  const pattern = new RegExp(`(${[...words].sort((a, b) => b.length - a.length).map(escape).join('|')})`, 'giu')
  const first = text.search(pattern)
  const start = first > AROUND ? startNear(text, first - AROUND / 2) : 0
  const parts = text.slice(start).split(pattern).flatMap((part, i) => (part ? [{text: part, matches: i % 2 === 1}] : []))
  return start ? [{text: '…', matches: false}, ...parts] : parts
}

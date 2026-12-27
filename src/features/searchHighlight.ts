export interface Part {
  text: string
  matches: boolean
}

const AROUND = 40
/** More than two lines of it aren't shown. */
const LONGEST = 400
const escape = (word: string) => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** At a space if there's one near, else between two characters: Chinese and Japanese have no spaces. */
const startNear = (text: string, wanted: number) => {
  const space = text.lastIndexOf(' ', wanted)
  if (space >= wanted - AROUND) return space + 1
  const splitsCharacter = /[\uDC00-\uDFFF]/.test(text[wanted])
  return splitsCharacter ? wanted + 1 : wanted
}

const cut = (text: string, start = 0) => text.slice(start, start + LONGEST).replace(/[\uD800-\uDBFF]$/, '') // not half a character

const LETTER = '[\\p{L}\\p{N}]'
const SPACELESS = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u
/** Only as a whole word, in scripts that have spaces between them. */
const patternOf = (word: string) => (SPACELESS.test(word) ? escape(word) : `(?<!${LETTER})${escape(word)}(?!${LETTER})`)

/** Cuts a message around its first match and splits it where the matches are. */
export const markMatches = (body: string, words: readonly string[]): Part[] => {
  const text = body.replace(/\s+/g, ' ').trim()
  if (!words.length) return [{text: cut(text), matches: false}]
  // Longest first, so that all of 湖水 is marked when 湖 matched too.
  const pattern = new RegExp(`(${[...words].sort((a, b) => b.length - a.length).map(patternOf).join('|')})`, 'giu')
  const first = text.search(pattern)
  const start = first > AROUND ? startNear(text, first - AROUND / 2) : 0
  const parts = cut(text, start).split(pattern).flatMap((part, i) => (part ? [{text: part, matches: i % 2 === 1}] : []))
  return start ? [{text: '…', matches: false}, ...parts] : parts
}

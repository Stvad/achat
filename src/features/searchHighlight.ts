export interface Part {
  text: string
  matches: boolean
}

/** What stands before the match has to leave it room on two lines of a narrow list, also with large text. */
const BEFORE = 20
/** Not worth cutting off yet. */
const MOST_BEFORE = 26
/** Matches this close together are seen together. */
const NEAR = 40
/** More than two lines of it aren't shown. */
const LONGEST = 400
const escape = (word: string) => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** At a space if there's one near, else between two characters: Chinese and Japanese have no spaces. */
const startNear = (text: string, wanted: number, match: number) => {
  const space = text.indexOf(' ', wanted)
  if (space >= 0 && space < match - 1) return space + 1
  const splitsCharacter = /[\uDC00-\uDFFF]/.test(text[wanted])
  return splitsCharacter ? wanted + 1 : wanted
}

const cut = (text: string, start = 0) => text.slice(start, start + LONGEST).replace(/[\uD800-\uDBFF]$/, '') // not half a character

const LETTER = '[\\p{L}\\p{N}]'
const SPACELESS = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u
/** Only as a whole word, in scripts that have spaces between them. */
const patternOf = (word: string) => (SPACELESS.test(word) ? escape(word) : `(?<!${LETTER})${escape(word)}(?!${LETTER})`)

/** Where most of what was looked for is seen together. Short words, such as "the", say the least. */
const bestOf = (text: string, pattern: RegExp): number => {
  const matches = [...text.matchAll(pattern)]
  const worth = (at: number) => {
    const seen = new Set<string>()
    for (let i = at; i < matches.length && matches[i].index - matches[at].index < NEAR; i++) seen.add(matches[i][0].toLowerCase())
    return [...seen].join('').length
  }
  let [best, most] = [0, -1]
  matches.forEach(({index}, at) => {
    const now = worth(at)
    if (now > most) [best, most] = [index, now]
  })
  return best
}

/** Cuts a message around its best match and splits it where the matches are. */
export const markMatches = (body: string, words: readonly string[]): Part[] => {
  const text = body.replace(/\s+/g, ' ').trim()
  if (!words.length) return [{text: cut(text), matches: false}]
  // Longest first, so that all of 湖水 is marked when 湖 matched too.
  const pattern = new RegExp(`(${[...words].sort((a, b) => b.length - a.length).map(patternOf).join('|')})`, 'giu')
  const match = bestOf(text, pattern)
  const start = match > MOST_BEFORE ? startNear(text, match - BEFORE, match) : 0
  const parts = cut(text, start).split(pattern).flatMap((part, i) => (part ? [{text: part, matches: i % 2 === 1}] : []))
  return start ? [{text: '…', matches: false}, ...parts] : parts
}

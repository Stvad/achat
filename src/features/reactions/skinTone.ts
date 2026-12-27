const KEY = 'achat.skin-tone'
const MARKS = ['🏻', '🏼', '🏽', '🏾', '🏿']
/** What there is to choose from. A tone is its place in here. */
export const TONES = ['No skin tone', 'Light', 'Medium-light', 'Medium', 'Medium-dark', 'Dark']

const tonesIn = (emoji: string) => new Set(emoji.match(/[\u{1F3FB}-\u{1F3FF}]/gu))
/** Families have no tones, though each of the people in them does. The tones of the two pairs are from 2025: many phones would draw a coloured square beside them. */
const WITHOUT_TONES = /👪|👯|🤼|\u200d(👦|👧|🧒)/u
/** What takes a tone, and what is there instead. Not the hands between two people. */
const TAKES_TONE = /(?!(?<=\u200d)🤝)(\p{Emoji_Modifier_Base})(?:\ufe0f|[\u{1F3FB}-\u{1F3FF}])?/gu
const LOOKS_LIKE_TEXT = /^\P{Emoji_Presentation}$/u

/** The emoji in that tone, if it comes in tones. `null`: nobody chose, so it stays as it is. */
export const withTone = (emoji: string, tone: number | null): string => {
  if (tone === null || WITHOUT_TONES.test(emoji) || tonesIn(emoji).size > 1) return emoji
  return emoji.replace(TAKES_TONE, (_, base: string) => base + (tone ? MARKS[tone - 1] : LOOKS_LIKE_TEXT.test(base) ? '\ufe0f' : ''))
}
export const hasTone = (emoji: string) => tonesIn(emoji).size > 0

export const savedSkinTone = (): number | null => {
  try {
    const saved = localStorage.getItem(KEY)
    const tone = [...TONES.keys()].find(each => String(each) === saved)
    return tone ?? null
  } catch {
    return null
  }
}

export const saveSkinTone = (tone: number): void => {
  try {
    localStorage.setItem(KEY, String(tone))
  } catch (error) {
    console.warn('The skin tone wasn’t saved', error)
  }
}

export const forgetSkinTone = async (): Promise<void> => localStorage.removeItem(KEY)

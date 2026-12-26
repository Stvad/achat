import {hasTone, savedSkinTone, withTone} from './skinTone'

/** Until enough others have been used. */
export const DEFAULTS = ['👍', '❤️', '😂', '😮', '😢', '🙏']

const KEY = 'achat.quick-reactions'

/** The same emoji comes with and without the mark that asks for its coloured form. */
const unmarked = (emoji: string) => emoji.replace(/[\ufe0e\ufe0f]/g, '')
/** And in several skin tones. */
export const bare = (emoji: string) => unmarked(withTone(emoji, 0))
/** Whether two are the same but for the tone. */
export const differInTone = (one: string, other: string) => bare(one) === bare(other) && unmarked(one) !== unmarked(other)

/** Other apps also save words and addresses of pictures. A part of an emoji can be invisible. */
const isEmoji = (key: unknown): key is string =>
  typeof key === 'string' && /\p{Extended_Pictographic}|\p{Regional_Indicator}{2}|\u20e3/u.test(key) && [...new Intl.Segmenter().segment(key)].length === 1

/**
 * The ones used last, each staying where it was so the thumb learns where they are: a new one takes
 * the place of the one that wasn't used for longest. `recent` has the newest first.
 */
export const place = (before: readonly string[], recent: readonly string[]): string[] => {
  const used = recent.filter(isEmoji)
  const wanted = new Set([...new Set([...used, ...DEFAULTS].map(bare))].slice(0, DEFAULTS.length))
  const last = new Map(used.toReversed().map(emoji => [bare(emoji), emoji]))
  // Ours look right everywhere, but have no tone.
  const forms = new Map([...last, ...DEFAULTS.filter(emoji => !hasTone(last.get(bare(emoji)) ?? '')).map(emoji => [bare(emoji), emoji] as const)])
  const places = before.map(bare)
  const coming = [...wanted].filter(emoji => !places.includes(emoji))
  return places.map(emoji => forms.get(wanted.has(emoji) ? emoji : coming.shift()!)!)
}

const load = (): readonly string[] => {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(KEY) ?? 'null')
    if (Array.isArray(saved) && saved.every(isEmoji) && new Set(saved.map(bare)).size === DEFAULTS.length && saved.length === DEFAULTS.length) return saved
  } catch { /* as if nothing was saved */ }
  return DEFAULTS
}

const placed = (recent: readonly string[] | null): readonly string[] => {
  const before = load()
  if (!recent) return before
  const now = place(before, recent)
  try {
    localStorage.setItem(KEY, JSON.stringify(now))
  } catch (error) {
    console.warn('The places of the quick reactions weren’t saved', error)
  }
  return now
}

/** `recent` is null while it isn't known, for example offline. Then nothing moves. */
export const quickReactions = (recent: readonly string[] | null): readonly string[] => {
  const tone = savedSkinTone()
  return placed(recent).map(emoji => withTone(emoji, tone))
}

export const forgetQuickReactions = async (): Promise<void> => localStorage.removeItem(KEY)

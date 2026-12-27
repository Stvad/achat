import github from 'emojibase-data/en/shortcodes/github.json'
import slack from 'emojibase-data/en/shortcodes/iamcal.json'
import {emojiGroups, findEmoji, type Emoji} from '../reactions/emoji'
import {bare} from '../reactions/quick'

const MOST = 10

export interface Named {
  text: string
  /** One of its names: the one that `query` seems to mean. */
  name: string
}

const all = emojiGroups.flatMap(({emoji}) => emoji)
const spelled = (label: string) => label.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/[^a-z\d]+/g, '_').replace(/^_|_$/g, '')
const listed = (names: Record<string, string | string[]>) => ({code}: Emoji) => [names[code] ?? []].flat()
/** Where two emoji have the same name, it's that of the first of these. */
const SOURCES = [listed(slack), listed(github), ({name}: Emoji) => [spelled(name)]]

const byName = new Map(SOURCES.toReversed().flatMap(names => all.toReversed().flatMap(emoji => names(emoji).map(name => [name, emoji] as const))))
const namesOf = new Map(all.map(emoji => [emoji, [...new Set(SOURCES.flatMap(names => names(emoji)))].filter(name => byName.get(name) === emoji)]))
const byText = new Map(all.map(emoji => [bare(emoji.text), emoji]))

export const emojiNamed = (name: string): string | undefined => byName.get(name.toLowerCase())?.text

/** For the start of a name, or of a word that says the same. `used` has those used most first. */
export const findNamed = (query: string, used: readonly string[]): readonly Named[] => {
  const wanted = query.toLowerCase()
  const exact = byName.get(wanted)
  const starts = (name: string) => name.startsWith(wanted)
  const hasWord = (name: string) => name.split(/[_-]/).some((_, i, words) => words.slice(i).join('_').startsWith(wanted.replaceAll('-', '_')))
  const nameFor = (emoji: Emoji) => {
    const names = namesOf.get(emoji)!
    return names.find(name => name === wanted) ?? names.find(starts) ?? names.find(hasWord) ?? names[0]
  }
  const has = (test: (name: string) => boolean) => all.filter(emoji => namesOf.get(emoji)!.some(test))
  /** The shortest is the nearest to what's written: “hear” is ❤️ before 😍, which is “heart_eyes”. */
  const nearest = has(starts).sort((a, b) => nameFor(a).length - nameFor(b).length)
  // Digits are mostly a time.
  const others = /^\d+$/.test(wanted) ? [] : [...nearest, ...has(hasWord), ...findEmoji(wanted.replaceAll(/[_-]/g, ' '))]
  const matching = new Set(others)
  const favourites = used.map(text => byText.get(bare(text))).filter(emoji => emoji !== undefined && matching.has(emoji)) as Emoji[]
  return [...new Set([...(exact ? [exact] : []), ...favourites, ...others])].slice(0, MOST).map(emoji => ({text: emoji.text, name: nameFor(emoji)}))
}

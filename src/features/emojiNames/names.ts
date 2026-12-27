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

/** Slack has some with `-`, and nobody remembers which. */
const joined = (name: string) => name.replace(/(?<=\w)-/g, '_')

const byName = new Map(SOURCES.toReversed().flatMap(names => all.toReversed().flatMap(emoji => names(emoji).map(name => [joined(name), emoji] as const))))
const namesOf = new Map(all.map(emoji => [emoji, [...new Set(SOURCES.flatMap(names => names(emoji).map(joined)))].filter(name => byName.get(name) === emoji)]))
const byText = new Map(all.map(emoji => [bare(emoji.text), emoji]))

const find = (name: string) => byName.get(joined(name.toLowerCase()))
export const emojiNamed = (name: string): string | undefined => find(name)?.text

/** For the start of a name, or of a word that says the same. The first is the one that Enter takes. `used` has those used most first. */
export const findNamed = (query: string, used: readonly string[]): readonly Named[] => {
  const wanted = joined(query.toLowerCase())
  const isTime = /^\d+$/.test(wanted)
  const favourites = used.map(text => byText.get(bare(text)))
  const others = new Set(findEmoji(wanted.replaceAll('_', ' ')))
  const found = all.flatMap(emoji => {
    const names = namesOf.get(emoji)!
    const hasWord = [...names, emoji.words.replaceAll(' ', '_')].some(name => `_${name}_`.includes(`_${wanted}_`))
    const place = favourites.indexOf(emoji)
    const starting = names.find(name => name.startsWith(wanted))
    const later = names.find(name => name.includes(`_${wanted}`))
    // From what's meant most likely.
    const rank = [names.includes(wanted), place >= 0 && (hasWord || starting || later), names.some(name => name.startsWith(`${wanted}_`)), starting, later, others.has(emoji)].findIndex(Boolean)
    if (rank < 0 || (isTime && rank > 0)) return []
    const name = names.find(name => name === wanted) ?? starting ?? later ?? names[0]
    // The shortest is the nearest to what's written: “hear” is ❤️ before 😍, which is “heart_eyes”.
    return [{text: emoji.text, name, order: [rank, place < 0 ? Infinity : place, starting?.length ?? 0]}]
  })
  const byOrder = ({order: one}: {order: number[]}, {order: other}: {order: number[]}) => {
    const at = one.findIndex((value, i) => value !== other[i])
    return at < 0 ? 0 : one[at] < other[at] ? -1 : 1
  }
  return found.sort(byOrder).slice(0, MOST).map(({text, name}) => ({text, name}))
}

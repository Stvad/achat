import emoji from 'emojibase-data/en/compact.json'

export interface Emoji {
  text: string
  /** By which Emojibase lists its other names. */
  code: string
  name: string
  /** Everything it can be found by. */
  words: string
}

/** Emojibase numbers its groups. The missing one holds only skin tones and hair. */
const GROUPS: readonly [number, string][] = [
  [0, 'Smileys'], [1, 'People'], [3, 'Animals and nature'], [4, 'Food and drink'], [5, 'Travel and places'], [6, 'Activities'], [7, 'Objects'], [8, 'Symbols'], [9, 'Flags'],
]

export const emojiGroups: readonly {name: string; emoji: readonly Emoji[]}[] = GROUPS.map(([number, name]) => ({
  name,
  emoji: emoji.filter(({group}) => group === number).map(({unicode, hexcode, label, tags = []}) => ({text: unicode, code: hexcode, name: label, words: [label, ...tags].join(' ').toLowerCase()})),
}))

/** Every word has to start one of the emoji's words. Names win over tags. */
export const findEmoji = (query: string): readonly Emoji[] => {
  const wanted = query.toLowerCase().split(/\s+/).filter(Boolean)
  const starts = (text: string) => wanted.every(word => ` ${text}`.includes(` ${word}`))
  const found = emojiGroups.flatMap(group => group.emoji).filter(({words}) => starts(words))
  return [...found.filter(({name}) => starts(name.toLowerCase())), ...found.filter(({name}) => !starts(name.toLowerCase()))]
}

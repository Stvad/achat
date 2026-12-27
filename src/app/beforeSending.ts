import type {Mention} from '@/chat/api'
import {toOutgoing} from '../../shared/markdown'
import type {BeforeSending} from './extensionPoints'

/** Whom the words tell of the message. It doesn't show in them, so nothing else than what was typed may change it. */
const reached = (body: string, mentions: readonly Mention[]): string => {
  const {mentions: people, mentions_room: everyone} = toOutgoing({body, mentions})
  return JSON.stringify([everyone, [...new Set(people)].sort()])
}

/** What becomes of the words in a text box when they're sent, or the same words. */
export const wordsToSend = (all: readonly BeforeSending[], {typed, mentions, ...at}: Parameters<BeforeSending['words']>[1] & {typed: string; mentions: readonly Mention[]}): string =>
  all.reduce((before, one) => {
    try {
      const words = one.words(before, at).trim()
      return words && words !== before && reached(words, mentions) === reached(typed, mentions) ? words : before
    } catch (error) {
      console.warn(`“${one.id}” couldn’t change what’s sent`, error)
      return before
    }
  }, typed)

/** A piece of what will be sent. */
export interface Piece {
  words: string
  /** For one that differs from what was typed: where that ended. */
  typedTo: number | null
}
const isGap = (char: string) => /\s/.test(char)
/** Whole words, because a mark on half of one is hard to see, and one on something that's gone impossible. */
const compare = (typed: string, words: string, from: number): Piece[] => {
  if (typed === words) return [{words, typedTo: null}]
  const most = Math.min(typed.length, words.length)
  let start = 0
  while (start < most && typed[start] === words[start]) start++
  let end = 0
  while (end < most - start && typed.at(-1 - end) === words.at(-1 - end)) end++
  while (start > 0 && !isGap(words[start - 1])) start--
  while (end > 0 && !isGap(words[words.length - end])) end--
  return [
    {words: words.slice(0, start), typedTo: null}, {words: words.slice(start, words.length - end), typedTo: from + typed.length - end}, {words: words.slice(words.length - end), typedTo: null},
  ].filter(piece => piece.typedTo !== null || piece.words)
}
/** In words nothing is hidden about accents, or about what holds an emoji of several parts together. */
const HIDDEN = /((?![\n\t ]|(?<=[\p{Extended_Pictographic}\p{Emoji_Modifier}\ufe0f])\u200d(?=\p{Extended_Pictographic})|(?<=[\p{Extended_Pictographic}0-9#*])\ufe0f)[\p{C}\p{Z}\p{Default_Ignorable_Code_Point}\u2800\u{1D159}\u{13441}])/u
/** Cut so that each second part is a character that can't be seen, or looks like another. */
export const cutAtHidden = (words: string): readonly string[] => words.split(HIDDEN)

/** What differs, line by line if there are as many as before, or else from the first difference to the last. */
export const piecesOf = (typed: string, words: string): readonly Piece[] => {
  const [before, after] = [typed, words].map(text => text.split('\n'))
  if (before.length !== after.length) return compare(typed, words, 0)
  let from = 0
  return after.flatMap((line, i) => {
    const pieces = compare(before[i], line, from)
    from += before[i].length + 1
    return i === 0 ? pieces : [{words: '\n', typedTo: null}, ...pieces]
  })
}

import {backgroundFacet, composerSuggestersFacet, type ComposerSuggester} from '@/app/extensionPoints'
import type {ChatApi} from '@/chat/api'
import {keyboards} from '@/app/shortcuts'
import {loadEarly} from '../loadEarly'
import {DEFAULTS} from '../reactions/quick'
import {savedSkinTone, withTone} from '../reactions/skinTone'
import {endsInCode} from './code'

// As large as the picker's list, so it has a file of its own.
let names: typeof import('./names') | undefined
/** Asking for a file takes a moment even once it's there, and someone types on. */
const loadNames = async () => names ??= await import('./names')

const used = new WeakMap<ChatApi['reactions'], {recent: readonly string[] | null; most: readonly string[]}>()
/** As far as it's known by now: writing doesn't wait for it. That asks the server, so only once after each reaction. */
const usedMost = ({reactions}: ChatApi): readonly string[] => {
  const recent = reactions.recent()
  const before = used.get(reactions)
  if (before?.recent === recent) return before.most
  const now = {recent, most: before?.most ?? recent ?? []}
  used.set(reactions, now)
  reactions.frequent().then(most => { now.most = most }, () => {})
  return now.most
}

/** Where a new word starts. After anything else it's a time, an address or something in code. */
const START = String.raw`(?<=^|[\s(*~\p{Extended_Pictographic}\p{Emoji_Modifier}\p{Regional_Indicator}\ufe0f\u20e3\u{e007f}])`
/** With a colon at both ends hardly anything else is meant, so it can also follow a sentence's end or a quotation mark. */
const WHOLE_START = String.raw`(?<![\p{L}\p{N}:/\\_-])`
const NAME = String.raw`[a-zA-Z\d+-][\w+-]*`
const isInAddress = (before: string) => /:\/\/\S*$/.test(before)

export const emojiSuggester: ComposerSuggester = {
  id: 'emoji',
  // One letter alone is a smiley, such as :D.
  trigger: new RegExp(`${START}:(?=\\S{2})${NAME}$|${WHOLE_START}:${NAME}:$`, 'u'),
  suggest: async ({0: typed, index, input}, _, chat) => {
    const before = input.slice(0, index)
    // A phone's own keyboard has emoji, nearer than the colon.
    if (!keyboards.matches || isInAddress(before) || endsInCode(before)) return []
    const {emojiNamed, findNamed} = await loadNames()
    const isWhole = typed.endsWith(':')
    const name = typed.replaceAll(':', '')
    const whole = isWhole ? emojiNamed(name) : undefined
    const found = isWhole ? (whole ? [{text: whole, name}] : []) : findNamed(name, [...usedMost(chat), ...DEFAULTS])
    return found.map(({text, name}) => {
      const toned = withTone(text, savedSkinTone())
      return {id: toned, label: toned, detail: `:${name}:`, text: toned, ...(isWhole && {atOnce: true})}
    })
  },
}

export const emojiNamesFeature = [
  composerSuggestersFacet.of(emojiSuggester),
  backgroundFacet.of({id: 'load-emoji-names', start: loadEarly(async () => { if (keyboards.matches) await loadNames() })}),
]

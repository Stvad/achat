import {backgroundFacet, composerSuggestersFacet, type ComposerSuggester} from '@/app/extensionPoints'
import type {ChatApi} from '@/chat/api'
import {loadEarly} from '../loadEarly'
import {DEFAULTS} from '../reactions/quick'
import {savedSkinTone, withTone} from '../reactions/skinTone'
import {endsInCode} from './code'

/** Not on a phone: its keyboard has emoji, nearer than the colon. */
const keyboards = matchMedia('(any-hover: hover)')
// As large as the picker's list, so it has a file of its own.
const loadNames = () => import('./names')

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

const isInAddress = (before: string) => /:\/\/\S*$/.test(before)

export const emojiSuggester: ComposerSuggester = {
  id: 'emoji',
  // After a letter or a digit it's a time, an address or something in code. One letter alone is a smiley, such as :D.
  trigger: /(?<=^|[\s(*~\p{Extended_Pictographic}\p{Emoji_Modifier}\p{Regional_Indicator}\ufe0f]):([\w+-]{2,}|[\w+-]+:)$/u,
  suggest: async ({1: typed, index, input}, _, chat) => {
    const before = input.slice(0, index)
    if (!keyboards.matches || isInAddress(before) || endsInCode(before)) return []
    const {emojiNamed, findNamed} = await loadNames()
    const isWhole = typed.endsWith(':')
    const name = typed.replace(':', '')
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

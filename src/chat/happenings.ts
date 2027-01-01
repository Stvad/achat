import type {MembershipChangeView, TimelineItemView} from '@/engine/generated/protocol'
import type {Happening, HappeningPerson} from './api'
import {tellApart} from './lookalike'
import {nameOf} from './names'
import {possibleTime} from './time'
import {plainLine} from './words'

const MEMBERSHIPS: Partial<Record<MembershipChangeView, Happening['kind']>> = {
  joined: 'joined', invitation_accepted: 'joined', left: 'left', kicked: 'removed', banned: 'banned', kicked_and_banned: 'banned',
}
const ENCRYPTS = 'm.megolm.v1.aes-sha2'

/** What's read of an item in the engine's list. */
export type Loaded = Pick<TimelineItemView, 'id' | 'row' | 'event_id' | 'sender' | 'sender_name' | 'sender_name_ambiguous' | 'timestamp' | 'content'>

type What = Pick<Happening, 'kind' | 'name'> & {personId: string}

/** Null for what isn't worth a line, such as an invitation, somebody's new picture, or the topic. */
const whatHappened = ({sender, content}: Loaded): What | null => {
  if (!sender) return null
  if (content.kind === 'call_invite') return {kind: 'called', personId: sender, name: null}
  if (content.kind === 'membership') {
    // Everybody may delete what they did themselves, also that they joined. The engine then knows only whom it was about.
    const isDeleted = content.change === 'other' && content.display_name === null
    const kind = isDeleted ? 'unclear' : MEMBERSHIPS[content.change]
    return kind ? {kind, personId: content.user_id, name: null} : null
  }
  // With another key it's nothing that anybody goes by.
  if (content.kind !== 'state_event' || content.state_key !== '') return null
  if (content.change?.kind === 'room_name') return {kind: 'named', personId: sender, name: shortened(content.change.name, LONGEST_ROOM)}
  // Whoever may change the settings can send this with anything in it.
  const turnsOn = content.event_type === 'm.room.encryption' && (content.content as {algorithm?: unknown} | null)?.algorithm === ENCRYPTS && !content.prev_content
  return turnsOn ? {kind: 'encrypted', personId: sender, name: null} : null
}

const [LONGEST_PERSON, LONGEST_ROOM] = [40, 60]
/** What looks like the quotes that names are shown in. More signs do than anybody can list, so `.theirs` also looks different
 *  from achat's words. */
const [OPENING, CLOSING] = [/[“„«‟❝〝‶˵🙶]/gu, /[”»"❞〞〟＂″‴⁗ʺˮ˝˶״〃⹂🙷🙸]/gu]
/** Two single ones look like a double one, also with something between them that can't be seen. */
const DOUBLED = /['’‘‛＇`´ʼʻʹˈˊˋ′‵׳](?:\p{Default_Ignorable_Code_Point}*['’‘‛＇`´ʼʻʹˈˊˋ′‵׳])+/gu
/** Others choose names, and here they stand in a sentence of achat's. So they can't bring lines, gaps or directions of
 *  their own, nor end the quotes that they're shown in. Null if there's nothing to see. */
const shortened = (name: string | null, longest: number): string | null => {
  const line = plainLine(name ?? '')?.replace(OPENING, '‘').replace(CLOSING, '’').replace(DOUBLED, '’')
  if (!line) return null
  const chars = [...line]
  return chars.length > longest ? `${chars.slice(0, longest).join('').trimEnd()}…` : line
}

/** Everybody in these, by what they're called now. */
const namesIn = (items: readonly Loaded[]): (id: string) => string => {
  const people = new Map<string, {name: string | null; ambiguous: boolean}>()
  for (const {sender, sender_name: name, sender_name_ambiguous: ambiguous} of items.toReversed())
    if (sender && !people.has(sender)) people.set(sender, {name: shortened(name, LONGEST_PERSON), ambiguous})
  for (const {content} of items) {
    if (content.kind !== 'membership' || people.get(content.user_id)?.name) continue
    // Only this event says so. Whoever removes somebody can write any name there, and who has that name may not be loaded.
    people.set(content.user_id, {name: shortened(content.display_name, LONGEST_PERSON), ambiguous: true})
  }
  const apart = tellApart([...people].map(([id, {name}]) => ({id, name})))
  return id => {
    const {name, ambiguous} = people.get(id)!
    // Not cut short, or two people could come out the same.
    return nameOf(shortened(id, Infinity) ?? id, name, ambiguous || apart.get(id) !== name)
  }
}

/** Whoever made the chat, if it begins with this. They always come into it next. */
const founderIn = (items: readonly Loaded[], i: number): string | null => {
  const {content, sender} = items[i]
  if (content.kind !== 'state_event' || content.event_type !== 'm.room.create') return null
  const next = items.slice(i + 1).find(item => item.sender)
  return next?.content.kind === 'membership' && next.content.change === 'joined' ? sender : null
}

/** Reads from what a room has loaded what happened there besides messages. `shown` are the ids of those that are shown.
 *  `confirms` says whether encryption was turned on with this one, as the engine's list doesn't. Null while that isn't known: then none after it is asked about.
 *  Gives the same list back where nothing changed, so that nothing is drawn again for it. */
export const createHappenings = (me: string) => {
  let previous: readonly Happening[] = []
  let known = '[]'
  return (items: readonly Loaded[], shown: ReadonlySet<string>, confirms: (item: Loaded) => boolean | null): readonly Happening[] => {
    const found: {item: Loaded; what: What; after: string | null}[] = []
    let after: string | null = null
    /** Whoever made the chat, for as long as they're alone in setting it up: then nothing has changed for anybody. */
    let founder: string | null = null
    let encryption: boolean | null = false
    for (const [i, item] of items.entries()) {
      founder = founderIn(items, i) ?? founder
      if (item.sender && (item.sender !== founder || item.row === 'message')) founder = null
      if (shown.has(item.id)) after = item.id
      const what = whatHappened(item)
      if (!what || (founder && what.kind !== 'called')) continue
      if (what.kind === 'encrypted') {
        if (encryption !== false) continue
        encryption = confirms(item)
        if (!encryption) continue
      }
      found.push({item, what, after})
    }
    if (!found.length && !previous.length) return previous
    const nameFor = namesIn(items)
    const person = (id: string): HappeningPerson => ({id, name: nameFor(id), me: id === me})
    const next = found.map(({item, what: {kind, personId, name}, after}): Happening =>
      ({id: item.id, kind, at: possibleTime(item.timestamp), person: person(personId), by: person(item.sender!), name, after}))
    const now = JSON.stringify(next)
    if (now !== known) [previous, known] = [next, now]
    return previous
  }
}

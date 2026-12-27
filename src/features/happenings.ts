import {happeningWordsFacet, type LinePart} from '@/app/extensionPoints'
import type {Happening, HappeningPerson} from '@/chat/api'

type Said = readonly Happening[]

const nameOf = ({me, name}: HappeningPerson, you: string): LinePart => (me ? you : {theirs: name})
/** Everybody it's about, once. */
const everyone = (happened: Said, you = 'you'): LinePart[] => {
  const people = [...new Map(happened.map(({person}) => [person.id, person])).values()]
  return people.flatMap((person, i) => (i === 0 ? [nameOf(person, you)] : [i === people.length - 1 ? ' and ' : ', ', nameOf(person, 'you')]))
}
const doer = ([{by}]: Said) => nameOf(by, 'You')

const sayName = (happened: Said): LinePart[] => {
  const {name} = happened.at(-1)! // only the last one still counts
  return name === null ? [doer(happened), ' took away this conversation’s name'] : [doer(happened), ' named this conversation “', {theirs: name}, '”']
}

/** What the lines between messages say. Two are fixed: in an encrypted chat, who joins can read from then on. */
export const happeningsFeature = [
  happeningWordsFacet.of({fixed: true, id: 'joined', kind: 'joined', say: happened => [...everyone(happened, 'You'), ' joined']}),
  happeningWordsFacet.of({id: 'left', kind: 'left', say: happened => [...everyone(happened, 'You'), ' left']}),
  happeningWordsFacet.of({id: 'removed', kind: 'removed', say: happened => [doer(happened), ' removed ', ...everyone(happened)]}),
  happeningWordsFacet.of({id: 'banned', kind: 'banned', say: happened => [doer(happened), ' banned ', ...everyone(happened)]}),
  happeningWordsFacet.of({id: 'named', kind: 'named', say: sayName}),
  happeningWordsFacet.of({fixed: true, id: 'encrypted', kind: 'encrypted', say: happened => [doer(happened), ' turned on encryption']}),
]

import {formatTime} from '@/app/dates'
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
  return name === null ? [doer(happened), ' took away this conversation’s name'] : [doer(happened), ' named this conversation ', {theirs: name}]
}

const sayCalled = (happened: Said): LinePart[] => {
  const [times, last] = [happened.length, formatTime(happened.at(-1)!.at)]
  return [doer(happened), ` called ${times > 1 ? `${times} times, the last ` : ''}at ${last}${happened[0].by.me ? '' : '. achat can’t take calls yet'}`]
}

/** What the lines between messages say. In an encrypted chat, whoever is there can read, so what tells that is fixed. */
export const happeningsFeature = [
  happeningWordsFacet.of({id: 'called', say: sayCalled}),
  happeningWordsFacet.of({fixed: true, id: 'joined', say: happened => [...everyone(happened, 'You'), ' joined']}),
  happeningWordsFacet.of({fixed: true, id: 'unclear', say: happened => [...everyone(happened, 'You'), ' may have joined or left, but the details are gone']}),
  happeningWordsFacet.of({id: 'left', say: happened => [...everyone(happened, 'You'), ' left']}),
  happeningWordsFacet.of({id: 'removed', say: happened => [doer(happened), ' removed ', ...everyone(happened)]}),
  happeningWordsFacet.of({id: 'banned', say: happened => [doer(happened), ' banned ', ...everyone(happened)]}),
  happeningWordsFacet.of({id: 'named', say: sayName}),
  happeningWordsFacet.of({fixed: true, id: 'encrypted', say: happened => [doer(happened), ' turned on encryption']}),
]

import {noticesFacet, personActionsFacet, screensFacet} from '@/app/extensionPoints'
import {VERIFY_PERSON, verifyHref} from '@/app/route'
import {Asked} from './Asked'
import {VerifyPerson} from './VerifyPerson'

export const verifyPersonFeature = [
  screensFacet.of({id: VERIFY_PERSON, title: 'Who is this?', Component: VerifyPerson}),
  personActionsFacet.of({
    id: 'verify', label: ({id}, {chat}) => (chat.identities.of(id)?.trust === 'verified' ? 'About verifying' : 'Verify'), applies: person => !person.me,
    run: person => { location.hash = verifyHref(person.id) },
  }),
  noticesFacet.of({id: 'asked-to-verify-person', Component: Asked}, {precedence: -1}),
]

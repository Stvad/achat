import {actionsFacet, noticesFacet, screensFacet} from '@/app/extensionPoints'
import {VERIFY_PERSON, verifyHref} from '@/app/route'
import {Asked} from './Asked'
import {VerifyPerson} from './VerifyPerson'

export const verifyPersonFeature = [
  screensFacet.of({fixed: true, id: VERIFY_PERSON, title: 'Who is this?', Component: VerifyPerson}),
  actionsFacet.of({
    fixed: true, about: 'person', id: 'verify', label: ({person, chat}) => (chat.identities.of(person.id)?.trust === 'verified' ? 'About verifying' : 'Verify'), applies: ({person}) => !person.me,
    run: ({person}) => { location.hash = verifyHref(person.id) },
  }),
  noticesFacet.of({fixed: true, id: 'asked-to-verify-person', Component: Asked}, {precedence: -1}),
]

import {actionsFacet, newChatRowsFacet, noticesFacet, roomFiltersFacet, screensFacet} from '@/app/extensionPoints'
import {screenHref} from '@/app/route'
import {Invited} from './Invited'
import {NewSpace} from './NewSpace'
import {AddRoom, InviteToSpace, SpaceScreen} from './SpaceScreen'
import {ADD_ROOM, INVITE, NEW_SPACE, SPACE} from './screens'

const SpaceIcon = () => <svg viewBox="0 0 24 24"><rect x="4" y="4" width="7" height="7" rx="2" /><rect x="13" y="4" width="7" height="7" rx="2" /><rect x="4" y="13" width="7" height="7" rx="2" /><rect x="13" y="13" width="7" height="7" rx="2" /></svg>

export const spacesFeature = [
  roomFiltersFacet.of({
    id: 'spaces', choices: chat => chat.spaces.list().map(({id, name, roomIds}) => ({
      id, label: name, matches: room => roomIds.has(room.id), about: {label: `About the space “${name}”`, href: screenHref(SPACE, id)},
    })),
  }),
  noticesFacet.of({id: 'invited-to-space', Component: Invited}),
  actionsFacet.of({about: 'app', id: NEW_SPACE, after: 'new-group', label: 'New space', run: ({open}) => open(screenHref(NEW_SPACE))}),
  newChatRowsFacet.of({id: NEW_SPACE, href: screenHref(NEW_SPACE), Icon: SpaceIcon}),
  screensFacet.of({id: NEW_SPACE, title: 'New space', Component: NewSpace}),
  screensFacet.of({id: SPACE, title: 'Space', Component: SpaceScreen}),
  screensFacet.of({id: ADD_ROOM, title: 'Add a room', Component: AddRoom}),
  screensFacet.of({id: INVITE, title: 'Invite to the space', Component: InviteToSpace}),
]

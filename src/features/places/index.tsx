import {actionsFacet, messageRenderersFacet, plusMenuFacet} from '@/app/extensionPoints'
import {coordinates} from './maps'
import {PinIcon} from './PinIcon'
import {PlaceMessage} from './PlaceMessage'
import './places.css'
import {SharePlace, WhereaboutsIn} from './SharePlace'

export const placesFeature = [
  messageRenderersFacet.of({id: 'place', matches: ({kind}) => kind === 'm.location' || kind === 'live-location', Component: PlaceMessage}),
  actionsFacet.of({
    about: 'message', id: 'copy-place', label: 'Copy coordinates', applies: ({message, chat}) => !!chat.places.of(message)?.place,
    run: ({message, chat}) => navigator.clipboard.writeText(coordinates(chat.places.of(message)!.place!)),
  }),
  actionsFacet.of({
    about: 'openRoom', id: 'share-place', label: 'Send your location', searchWords: 'place where share',
    run: ({roomId, threadId, chat, show}) => {
      if (!chat.identities.mayWrite(roomId)) throw new Error('Your location can’t be sent from here until you answer that warning.')
      show({label: 'Send your location', Component: ({close}) => <WhereaboutsIn roomId={roomId} threadId={threadId} close={close} />})
    },
  }),
  plusMenuFacet.of({id: 'share-place', label: 'Your location', Icon: PinIcon, Component: SharePlace}),
]

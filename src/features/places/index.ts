import {actionsFacet, messageRenderersFacet, plusMenuFacet} from '@/app/extensionPoints'
import {coordinates} from './maps'
import {PinIcon} from './PinIcon'
import {PlaceMessage} from './PlaceMessage'
import './places.css'
import {SharePlace} from './SharePlace'

export const placesFeature = [
  messageRenderersFacet.of({id: 'place', matches: ({kind}) => kind === 'm.location' || kind === 'live-location', Component: PlaceMessage}),
  actionsFacet.of({
    about: 'message', id: 'copy-place', label: 'Copy coordinates', applies: ({message, chat}) => !!chat.places.of(message)?.place,
    run: ({message, chat}) => navigator.clipboard.writeText(coordinates(chat.places.of(message)!.place!)),
  }),
  plusMenuFacet.of({id: 'share-place', label: 'Your location', Icon: PinIcon, Component: SharePlace}),
]

import {composerActionsFacet, messageActionsFacet, messageRenderersFacet} from '@/app/extensionPoints'
import {coordinates} from './maps'
import {PlaceMessage} from './PlaceMessage'
import './places.css'
import {SharePlace} from './SharePlace'

export const placesFeature = [
  messageRenderersFacet.of({id: 'place', matches: ({kind}) => kind === 'm.location' || kind === 'live-location', Component: PlaceMessage}),
  messageActionsFacet.of({
    id: 'copy-place', label: 'Copy coordinates', applies: (message, chat) => !!chat.places.of(message)?.place,
    run: (message, {chat}) => navigator.clipboard.writeText(coordinates(chat.places.of(message)!.place!)),
  }),
  composerActionsFacet.of({id: 'share-place', Component: SharePlace}),
]

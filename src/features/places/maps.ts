import type {Place} from '@/chat/api'

/** `toFixed`, because a plain number near zero is written like 1e-7, which people and Google misread. */
export const coordinates = ({latitude, longitude}: Place): string => `${latitude.toFixed(5)}, ${longitude.toFixed(5)}`

/** Phones open this in the Google Maps app if it's there, and otherwise in the browser
 *  (developers.google.com/maps/documentation/urls). Nobody at Google learns of the place before that. */
export const mapsHref = (place: Place): string =>
  `https://www.google.com/maps/search/?${new URLSearchParams({api: '1', query: coordinates(place).replace(' ', '')})}`

export const formatDistance = (metres: number): string => (metres < 1000 ? `${Math.ceil(metres)} m` : `${(metres / 1000).toFixed(metres < 10_000 ? 1 : 0)} km`)

import type {TimelineItemContentView} from '@/engine/generated/protocol'
import type {Message} from './api'
import type {ChatCore} from './core'
import {answerTo} from './replies'
import {possibleTime} from './time'

/** A point on the map, in degrees. */
export interface Place {
  latitude: number
  longitude: number
  /** How far off it may be, in metres. */
  accuracy: number | null
}

/** What a message says about a place, checked: the sender wrote it. */
export interface SharedPlace {
  /** Null when it can't be read, or for a live one that hasn't said where yet. */
  place: Place | null
  /** Set when the sender's app keeps it up to date. */
  live: {updatedAt: number | null; until: number; ended: boolean} | null
}

export interface Places {
  /** Null for a message that isn't about a place. */
  of(message: Message): SharedPlace | null
  /** Resolves once it's in line to be sent. */
  send(roomId: string, outgoing: {place: Place; replyTo?: Message; threadId?: string | null}): Promise<void>
}

/** About a metre. More digits would only claim more than any phone knows. */
const DIGITS = 5
/** Half of the way around the earth. */
const MAX_ACCURACY = 20_000_000

const within = (value: unknown, limit: number): value is number => typeof value === 'number' && Math.abs(value) <= limit

/** What a `geo:` address (RFC 5870) says after its coordinates. */
const parametersOf = (uri: unknown): URLSearchParams =>
  new URLSearchParams(typeof uri === 'string' ? uri.toLowerCase().split(';').slice(1).join('&') : '')

const toPlace = (content: {latitude: unknown; longitude: unknown; geo_uri?: unknown}): Place | null => {
  const {latitude, longitude} = content
  const parameters = parametersOf(content.geo_uri)
  // In another system of coordinates the same numbers are somewhere else.
  if (!within(latitude, 90) || !within(longitude, 180) || (parameters.get('crs') ?? 'wgs84') !== 'wgs84') return null
  const accuracy = Number(parameters.get('u'))
  return {latitude, longitude, accuracy: accuracy > 0 && accuracy <= MAX_ACCURACY ? accuracy : null}
}

export const toGeoUri = ({latitude, longitude, accuracy}: Place): string => {
  // `toFixed`, because a plain number near zero is written like 1e-7, which RFC 5870 doesn't allow.
  const uri = `geo:${latitude.toFixed(DIGITS)},${longitude.toFixed(DIGITS)}`
  return accuracy === null ? uri : `${uri};u=${Math.ceil(accuracy)}`
}

/** What apps write by themselves for others that can't show a location, such as "Location was shared at
 *  geo:1,2 as of …" or "Ann was at geo:1,2". */
const WRITTEN_BY_AN_APP = /^(location was shared at|(user )?location|.{1,60} was at)?\s*geo:\S+( (as of|at) .*)?$/i
/** What the sender calls the place, if anything. */
export const placeWords = (body: string): string => (WRITTEN_BY_AN_APP.test(body.trim()) ? '' : body.trim())
/** For where only words can be shown, such as in a quote. */
export const placeName = (body: string): string => placeWords(body) || 'Location'
export const LIVE_NAME = 'Live location'

export const toSharedPlace = (content: TimelineItemContentView, now = Date.now()): SharedPlace | null => {
  if (content.kind === 'location') return {place: toPlace(content), live: null}
  if (content.kind !== 'live_location') return null
  const [until, updated] = [possibleTime(content.expires_at), content.updated_at]
  return {place: toPlace(content), live: {until, updatedAt: updated === null ? null : possibleTime(updated), ended: !content.live || until <= now}}
}

export const createPlaces = (core: ChatCore): Places => ({
  of: ({content}) => toSharedPlace(content as TimelineItemContentView),
  send: async (roomId, {place, ...answering}) => {
    const uri = toGeoUri(place)
    const {in_reply_to, thread_root} = answerTo(answering)
    // For apps that can't show a location.
    const body = `Location was shared at ${uri}`
    await core.engine.rpc.messages.sendLocation({room_id: roomId, body, geo_uri: uri, in_reply_to, thread_root})
  },
})

import type {TimelineItemView} from '@/engine/generated/protocol'
import {GOES_ON} from '@/engine/background'
import type {DeliveryPlace} from '@/engine/uploads'
import type {ChatApi, LostUpload, Message, UploadOnItsWay} from './api'
import {contentOf, fields, type ChatCore} from './core'
import type {OwnMessage} from './message'
import {noteUpload} from './uploadNotes'
import {noteUploadSpeed, usualUploadSpeed} from './uploadSpeed'
import {fieldsOf, redactedBy} from './raw'
import {calledBy} from './words'
import {toOutgoing} from '../../shared/markdown'

/** The `mxc:` address of a message's file. The engine gives that, or JSON as in the message if it's encrypted. */
export const addressOf = ({content: {source}}: Pick<Message, 'content'>): string | null => {
  if (typeof source !== 'string') return null
  if (!source.startsWith('{')) return source
  try {
    const {file, url = fields(file).url} = fields(JSON.parse(source))
    return typeof url === 'string' ? url : null
  } catch {
    return null
  }
}

const isSame = (one: DeliveryPlace | undefined, other: DeliveryPlace) => !!one && (Object.keys(other) as (keyof DeliveryPlace)[]).every(key => one[key] === other[key])

/**
 * Files that are still on their way although their message is out (src/engine/deliveries.ts). The engine's worker knows them by their address, and
 * a message says which it has. So nothing has to be guessed. Once its message was seen here, that's kept with the file, for after a restart.
 */
export const createDeliveries = (core: ChatCore, {itemsIn, read}: {
  itemsIn: (roomId: string) => readonly TimelineItemView[]
  read: (roomId: string, item: TimelineItemView) => OwnMessage | null
}) => {
  const {engine} = core
  const {messages} = engine.rpc
  const ways = new Map<string, UploadOnItsWay>()
  const lost = new Map<string, number | null>()
  const places = new Map<string, DeliveryPlace>()
  /** Lost ones that are just being sent again or given up. */
  const busy = new Set<string>()
  core.onDispose(engine.onUpload(news => {
    const {address, size, sent, state, place, onlyHere} = news
    if (address === undefined) return
    if (place && !places.has(address)) places.set(address, place)
    const now = performance.now()
    const known = {...ways.get(address) ?? {size, sent, beganAt: now, allOutAt: null, isIn: false, usualSpeed: usualUploadSpeed()}, goesOn: GOES_ON && !onlyHere}
    if (state === 'lost') {
      ways.delete(address)
      lost.set(address, news.status)
    } else if (state === 'cancelled') ways.delete(address)
    else {
      lost.delete(address)
      if (state === 'going') ways.set(address, {...known, sent, allOutAt: known.allOutAt ?? (sent >= size ? now : null)})
      else if (state === 'sent') ways.set(address, {...known, sent: size, isIn: true})
      else ways.set(address, {...known, sent: 0, beganAt: now, allOutAt: null}) // the next try begins from zero
    }
    if (state === 'sent') noteUploadSpeed(size, news.sendMs + (news.answerMs ?? 0))
    if (state !== 'going' && state !== 'lost') noteUpload({...news, address: undefined, place: undefined, onlyHere: undefined, state}, {readyMs: null, storedMs: null})
    void core.changed()
  }))
  /** Only for one's own message with this address: anybody can name any. */
  const placeIn = (own: OwnMessage, address: string) => {
    if (!own.eventId) return // it isn't out yet
    const {content} = own as {content: {edited?: unknown}}
    const place = {roomId: own.roomId, eventId: own.eventId, threadId: own.threadId, name: calledBy(own), caption: content.edited ? own.caption ?? '' : null}
    if (isSame(places.get(address), place)) return
    places.set(address, place)
    engine.placeDelivery(address, place).catch(error => console.warn('Which message a file is for can’t be kept', error))
  }
  const forget = (address: string) => {
    ways.delete(address)
    lost.delete(address)
    void core.changed()
    engine.dropDelivery(address).catch(error => console.warn('A file that nobody needs any more is still kept', error))
  }
  const isStillIn = async ({roomId, eventId}: DeliveryPlace, address: string) => {
    const content = await contentOf(engine, roomId, eventId)
    return (fields(content.file).url ?? content.url) === address
  }
  // Also on another device, or by whoever may delete it. This one's own are dealt with where they're deleted. Anybody can write an event that says so
  // of any message, so what counts is whether the server still has it.
  core.onDispose(engine.onEvent(event => {
    if (event.type !== 'widget_room_event') return
    const heard = fieldsOf(event.event)
    const gone = redactedBy(heard)
    for (const [address, place] of gone.length ? places : []) {
      if (place.roomId !== heard.room_id || !gone.includes(place.eventId) || !(lost.has(address) || ways.get(address)?.isIn === false)) continue
      isStillIn(place, address).then(is => { if (!is) forget(address) }).catch(error => console.warn('Whether a message was deleted can’t be seen', error))
    }
  }))
  const lookIn = (roomId: string) => itemsIn(roomId).forEach(item => {
    const own = item.is_own ? read(roomId, item) : null
    const address = own && addressOf(own)
    if (address && lost.has(address)) placeIn(own, address)
  })
  /** In the queue of the room, as any deletion. If that's refused, people hear of it as of any other. */
  const remove = async ({roomId, eventId}: DeliveryPlace) => {
    await core.listed
    const isMember = core.rooms().some(room => room.room_id === roomId && room.state === 'joined')
    if (isMember) await messages.redact({room_id: roomId, event_id: eventId}) // nobody else may
  }
  /** Sending one again takes a while, and somebody can leave the room and come back, or have it open twice. */
  const alone = async (address: string, act: () => Promise<void>) => {
    if (busy.has(address)) throw new Error('This file is just being sent again or deleted.')
    busy.add(address)
    void core.changed()
    try {
      await act()
    } finally {
      busy.delete(address)
      void core.changed()
    }
  }
  const placeOf = ({address}: LostUpload): DeliveryPlace => {
    const place = places.get(address)
    if (!lost.has(address) || !place) throw new Error('This file isn’t lost.')
    return place
  }
  const api: Pick<ChatApi['uploads'], 'of' | 'lost' | 'sendAgain' | 'giveUp'> = {
    of: message => {
      const address = message.mine ? addressOf(message) : null
      const way = address === null ? undefined : ways.get(address)
      if (!way) return null
      const item = way.isIn ? null : core.item(message) // `message` can come from an extension, and say anything
      const own = item && read(message.roomId, item)
      if (own && addressOf(own) === address) placeIn(own, address!)
      // The browser takes only one for each tap in achat, and which one isn't known here.
      return {...way, goesOn: way.goesOn && ![...ways.values()].some(other => other !== way && !other.isIn)}
    },
    lost: roomId => {
      if (lost.size === 0) return []
      if (roomId !== undefined) lookIn(roomId)
      else if ([...lost.keys()].some(address => !places.has(address))) core.rooms().forEach(room => lookIn(room.room_id))
      const all = [...lost].map(([address, status]) => ({address, status, place: places.get(address) ?? null, isBusy: busy.has(address)}))
      return roomId === undefined ? all : all.filter(({place}) => place?.roomId === roomId)
    },
    sendAgain: async upload => alone(upload.address, async () => {
      const {address} = upload
      const place = placeOf(upload)
      const original = await contentOf(engine, place.roomId, place.eventId)
      const file = fields(original.file)
      if ((file.url ?? original.url) !== address) throw new Error('Its message is gone.')
      const again = await engine.sendAgain(address)
      if (!await isStillIn(place, address) || !lost.has(address)) throw new Error('Its message is gone.') // somebody deleted it meanwhile
      // The original doesn't say what its caption was changed to.
      const filename = original.filename ?? original.body
      const outgoing = place.caption === null ? null : toOutgoing({body: place.caption})
      await messages.sendRawEvent({room_id: place.roomId, event_type: 'm.room.message', content: {
        ...original,
        ...outgoing && {body: outgoing.body || filename, filename, format: outgoing.formatted ? 'org.matrix.custom.html' : undefined, formatted_body: outgoing.formatted ?? undefined},
        ...file.url ? {file: {...file, url: again}} : {url: again},
        'm.mentions': {}, // they were told by the first one
      }})
      forget(address)
      await remove(place) // or friends would have its picture twice
    }),
    giveUp: upload => alone(upload.address, async () => {
      if (upload.place) await remove(placeOf(upload))
      forget(upload.address)
    }),
  }
  return {
    api,
    /** Call it once a message was deleted. Somebody else's can name the same address, and says nothing about the file. */
    deleted: (message: Message) => {
      const address = message.mine ? addressOf(message) : null
      if (address !== null && (ways.has(address) || lost.has(address))) forget(address)
    },
  }
}

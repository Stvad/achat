import type {ChatApi, Message, UploadOnItsWay} from './api'
import {contentOf, eventIdOf, fields, type ChatCore} from './core'
import {alone, type OwnMessage} from './message'
import type {TimelineItemView} from '@/engine/generated/protocol'
import {noteUpload} from './uploadNotes'
import {noteUploadSpeed, usualUploadSpeed} from './uploadSpeed'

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

/**
 * Files that are still on their way although their message is out (src/engine/deliveries.ts). The engine's worker knows their address and nothing
 * else, and the message says it, so nothing has to be guessed, also after a restart.
 */
export const createDeliveries = (core: ChatCore, {itemsIn, read, remove}: {
  itemsIn: (roomId: string) => readonly TimelineItemView[]
  read: (roomId: string, item: TimelineItemView) => OwnMessage | null
  /** Deletes a message for everyone. */
  remove: (message: Message) => Promise<void>
}) => {
  const {engine} = core
  const ways = new Map<string, UploadOnItsWay>()
  const lost = new Map<string, {status: number | null}>()
  core.onDispose(engine.onUpload(news => {
    const {address, size, sent, state} = news
    if (address === undefined) return
    const now = performance.now()
    const known = ways.get(address) ?? {size, sent, beganAt: now, allOutAt: null, isIn: false, usualSpeed: usualUploadSpeed()}
    if (state === 'lost') {
      ways.delete(address)
      lost.set(address, {status: news.status})
    } else if (state === 'cancelled') ways.delete(address)
    else {
      lost.delete(address)
      if (state === 'going') ways.set(address, {...known, sent, allOutAt: known.allOutAt ?? (sent >= size ? now : null)})
      else if (state === 'sent') ways.set(address, {...known, sent: size, isIn: true})
      else ways.set(address, {...known, sent: 0, beganAt: now, allOutAt: null}) // the next try begins from zero
    }
    if (state === 'sent') noteUploadSpeed(size, news.sendMs + (news.answerMs ?? 0))
    if (state !== 'going' && state !== 'lost') noteUpload({...news, address: undefined, state}, {readyMs: null, storedMs: null})
    void core.changed()
  }))
  const forget = (address: string) => {
    ways.delete(address)
    lost.delete(address)
    void core.changed()
    return engine.dropDelivery(address)
  }
  const api: Pick<ChatApi['uploads'], 'of' | 'lost' | 'sendAgain'> = {
    of: message => (message.mine && ways.get(addressOf(message) ?? '')) || null,
    lost: roomId => (lost.size === 0 ? [] : itemsIn(roomId).flatMap(item => {
      const own = item.is_own ? read(roomId, item) : null
      const why = own && lost.get(addressOf(own) ?? '')
      return own?.status === 'sent' && why ? [{message: alone(own), ...why}] : [] // the server can refuse it before its message is out
    })),
    sendAgain: async message => {
      const address = addressOf(message)
      if (!message.mine || address === null || !lost.has(address)) throw new Error('This file isn’t lost.')
      const {'m.relates_to': relation, ...content} = await contentOf(engine, message.roomId, eventIdOf(message))
      const again = await engine.sendAgain(address)
      const file = fields(content.file)
      await engine.rpc.messages.sendRawEvent({room_id: message.roomId, event_type: 'm.room.message', content: {
        ...content, ...(file.url === address ? {file: {...file, url: again}} : {url: again}),
        'm.mentions': {}, // they were told by the first one
        ...relation !== undefined && {'m.relates_to': relation},
      }})
      await forget(address)
      await remove(message) // or friends would have its picture twice
    },
  }
  return {
    api,
    /** Call it once a message was deleted. Somebody else's can name the same address, and says nothing about the file. */
    deleted: (message: Message) => {
      const address = message.mine ? addressOf(message) : null
      if (address !== null && (ways.has(address) || lost.has(address))) void forget(address).catch(error => console.warn('A file that nobody needs any more is still kept', error))
    },
  }
}

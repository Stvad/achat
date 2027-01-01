import {CODE_TYPE, IN_FILE} from '../../shared/codeFile'
import {readClaims} from '../../shared/extension'
import type {ChatApi, ExtensionInFile, Message} from './api'
import {createCodeFiles, goOut, parseCodeFile, type CodeFile} from './codeFiles'
import {eventIdOf, fields, mayBeEncrypted, type ChatCore} from './core'
import {fieldsOf, type Raw} from './raw'
import {fileIn, fileOf} from './shared'
import {trustIssueIn} from './trust'

/** As any other app has it, when somebody saves it there. */
const fileNameFor = (name: string) => `${name.replace(/[^\p{L}\p{N} _-]+/gu, '').trim() || 'extension'}.js`

/** What a message says of the extension in its file. Null if it has none, or what it says can't be so. */
const read = ({msgtype, url, file, info, [IN_FILE]: about}: Raw): {name: string; file: CodeFile} | null => {
  const {hash, name} = fieldsOf(about)
  const found = msgtype === 'm.file' && typeof name === 'string' && name ? parseCodeFile({hash, size: fieldsOf(info).size, url, file}) : null
  return found && {name: name as string, file: found}
}

/** Messages with an extension that's too long for their text: to other apps, a file with some words. */
export const createExtensionFiles = (core: Pick<ChatCore, 'engine' | 'rooms'>): ChatApi['extensionFiles'] => {
  const {engine} = core
  const files = createCodeFiles(engine)
  const known = new Map<string, Promise<ExtensionInFile | null>>()
  /** The engine doesn't give what it doesn't know of the message on the screen, so it's asked for anew. The server can answer with any other, so this has to be by
   *  the same person, with the same file as its own, and it brings along how far it can be trusted itself. */
  const look = async (message: Message) => {
    const found = await engine.rpc.timeline.eventSource({room_id: message.roomId, event_id: eventIdOf(message), include_original: false})
    const {sender, content} = fields(JSON.parse(found.source))
    const [itsFile, shown] = [fileIn(content), fileOf((message.content as {source?: unknown}).source)]
    const brought = sender === message.senderId && itsFile !== null && itsFile === shown ? read(fields(content)) : null
    return brought && {...brought, trustIssue: trustIssueIn(core, message.roomId, found)}
  }
  const keyOf = ({roomId, eventId, content}: Message) => JSON.stringify([roomId, eventId, (content as {source?: unknown}).source])
  const unclear = () => new Error('achat can’t tell any more what this message brings, so it doesn’t show it.')
  return {
    in: message => {
      const {eventId, kind, attachment} = message
      if (kind !== 'm.file' || eventId === null || (attachment?.mime !== CODE_TYPE && !attachment?.filename.endsWith('.js'))) return Promise.resolve(null)
      const looking = known.get(keyOf(message)) ?? look(message).then(found => found && {name: found.name, hash: found.file.hash, size: found.file.size})
      known.set(keyOf(message), looking)
      looking.catch(() => known.delete(keyOf(message)))
      return looking
    },
    load: async (message, following) => {
      const found = await look(message)
      if (!found) throw unclear()
      // By this name and hash the button was made.
      const said = await known.get(keyOf(message))
      if (said && (said.name !== found.name || said.hash !== found.file.hash)) throw unclear()
      const source = await files.load(found.file, following)
      if (readClaims(source).name !== found.name) throw new Error('The file isn’t what its message says, so achat doesn’t show it.')
      return {source, trustIssue: found.trustIssue}
    },
    send: async (roomId, {source, words}, following = {}) => {
      const {name} = readClaims(source)
      if (name === null) throw new Error('This extension has no name.')
      const {hash, size, ...where} = await files.keep(source, mayBeEncrypted(core, roomId), following)
      goOut(following)
      await engine.rpc.messages.sendRawEvent({room_id: roomId, event_type: 'm.room.message', content: {
        msgtype: 'm.file', body: words, filename: fileNameFor(name), info: {mimetype: CODE_TYPE, size}, ...where, [IN_FILE]: {hash, name}, 'm.mentions': {},
      }})
    },
  }
}

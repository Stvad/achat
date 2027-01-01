import {CODE_TYPE, IN_FILE} from '../../shared/codeFile'
import {readClaims} from '../../shared/extension'
import type {ChatApi, ExtensionInFile} from './api'
import {createCodeFiles, parseCodeFile, type CodeFile} from './codeFiles'
import {contentOf, eventIdOf, type ChatCore} from './core'
import {fieldsOf, type Raw} from './raw'

/** As any other app has it, when somebody saves it there. */
const fileNameFor = (name: string) => `${name.replace(/[^\p{L}\p{N} _-]+/gu, '').trim() || 'extension'}.js`

/** What a message says of the extension in its file. Null if it has none, or what it says can't be so. */
const read = ({msgtype, url, file, info, [IN_FILE]: about}: Raw): {name: string; file: CodeFile} | null => {
  const {hash, name} = fieldsOf(about)
  const found = msgtype === 'm.file' && typeof name === 'string' && name ? parseCodeFile({hash, size: fieldsOf(info).size, url, file}) : null
  return found && {name: name as string, file: found}
}

/** Messages with an extension that's too long for their text: to other apps, a file with some words. */
export const createExtensionFiles = ({engine, rooms}: Pick<ChatCore, 'engine' | 'rooms'>): ChatApi['extensionFiles'] => {
  const files = createCodeFiles(engine)
  const known = new Map<string, Promise<ExtensionInFile | null>>()
  return {
    in: ({roomId, eventId, kind, attachment}) => {
      if (kind !== 'm.file' || eventId === null || (attachment?.mime !== CODE_TYPE && !attachment?.filename.endsWith('.js'))) return Promise.resolve(null)
      const looking = known.get(eventId) ?? contentOf(engine, roomId, eventId).then(content => {
        const found = read(content)
        return found && {name: found.name, hash: found.file.hash}
      })
      known.set(eventId, looking)
      looking.catch(() => known.delete(eventId))
      return looking
    },
    load: async message => {
      const found = read(await contentOf(engine, message.roomId, eventIdOf(message)))
      if (!found) throw new Error('There’s no extension in this message any more.')
      const source = await files.load(found.file)
      // The button had this name on it.
      if (readClaims(source).name !== found.name) throw new Error('The file isn’t what its message says, so achat doesn’t show it.')
      return source
    },
    send: async (roomId, {source, words}) => {
      const {name} = readClaims(source)
      if (name === null) throw new Error('This extension has no name.')
      // Encrypted also if nobody knows whether the conversation is.
      const {hash, size, ...where} = await files.keep(source, rooms().find(({room_id}) => room_id === roomId)?.encrypted !== false)
      await engine.rpc.messages.sendRawEvent({room_id: roomId, event_type: 'm.room.message', content: {
        msgtype: 'm.file', body: words, filename: fileNameFor(name), info: {mimetype: CODE_TYPE, size}, ...where, [IN_FILE]: {hash, name}, 'm.mentions': {},
      }})
    },
  }
}

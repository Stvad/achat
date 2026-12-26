import type {ChatApi, OutgoingText} from '@/chat/api'

const NAME = 'claude'
/** What the model writes for it now and then. Most are words of their own, so they count only after a greeting. */
const LIKE_IT = new Set(['claud', 'klaude', 'klaud', 'cloude', 'cloud', 'clod', 'clot', 'clote', 'clude', 'clawed'])
const GREETINGS = 'hey|hi|hello|ok|okay|at'
/** What it writes for “at”. */
const LIKE_AT = ['add', 'but']

const START = new RegExp(String.raw`^(?:(${GREETINGS}|${LIKE_AT.join('|')})[,.!]?\s+)?([\p{L}\p{N}]+)(?=[\s,.:;!?])`, 'iu')
/** The model puts a comma after a name that's being called, and none in “Claude said”. */
const PAUSE = /^[,.:;!?]\s+(?!(?:who|which|and|or)\b)(?=\S)/i
const POLITE = String.raw`please|(?:can|could|would|will) you`
/** Without a comma, only words that can't go on after “Claude” when somebody talks about it: “Claude makes”, not “Claude make”. So not “put” or “let”. */
const REQUEST = new RegExp(String.raw`^[,.:;!?]?\s+(?:${POLITE}|i|i['’]\w+|we|let['’]?s|make|add|show|change|fix|move|remove|turn|build|try|tell|give|find|write|help|stop)\b(?!['’])`, 'i')
const POLITE_REQUEST = new RegExp(String.raw`^\s+(?:${POLITE})\b`, 'i')

/** The words with “@Claude” where somebody called it at the very start, or null if they didn't. */
export const withName = (heard: string): string | null => {
  const [start, greeting = '', name] = START.exec(heard) ?? []
  if (!start) return null
  const rest = heard.slice(start.length)
  const isName = name.toLowerCase() === NAME
  const isCalled = LIKE_AT.includes(greeting.toLowerCase()) ? isName && REQUEST.test(rest)
    : isName ? PAUSE.test(rest) || REQUEST.test(rest)
    : !!greeting && LIKE_IT.has(name.toLowerCase()) && (PAUSE.test(rest) || POLITE_REQUEST.test(rest))
  return isCalled ? `@Claude${rest}` : null
}

/** What to add to your voice message. If you called Claude and its account is in the room, that becomes a
 *  mention, so that everybody sees it was asked. It has no other sign than its name, which the chat API
 *  gives with the id where two could be mixed up, and it reads only rooms without encryption. */
export const createCaption = async (chat: Pick<ChatApi, 'room' | 'people'>, roomId: string, heard: string): Promise<Pick<OutgoingText, 'body' | 'mentions'>> => {
  const body = withName(heard)
  if (body === null || chat.room(roomId)?.encrypted !== false) return {body: heard}
  const claude = (await chat.people.inRoom(roomId)).find(({name, me, invited}) => name === 'Claude' && !me && !invited)
  return claude ? {body, mentions: [{userId: claude.id, text: '@Claude'}]} : {body: heard}
}

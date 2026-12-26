import type {ChatApi, OutgoingText} from '@/chat/api'

const NAME = 'claude'
/** What the model writes for it now and then. Most are words of their own, so they count only after a greeting. */
const LIKE_IT = new Set(['claud', 'klaude', 'klaud', 'cloude', 'cloud', 'clod', 'clot', 'clote', 'clude', 'clawed'])
const GREETINGS = 'hey|hi|hello|ok|okay|at'
/** What it writes for “at”. */
const LIKE_AT = ['add', 'but']

const START = new RegExp(String.raw`^(?:(${GREETINGS}|${LIKE_AT.join('|')})[,.!]?\s+)?([\p{L}\p{N}]+)(?=[\s,.:;!?])`, 'iu')
const POLITE = String.raw`please|(?:can|could|would|will) you`
const begins = (words: string) => new RegExp(String.raw`^\s+(?:${words})\b(?!['’])`, 'i')
const isPolite = begins(POLITE)
/** Words that can't go on after “Claude” when somebody talks about it: “Claude makes”, not “Claude make”. So
 *  not “put”, which is also the past, or “fix”, which is also a thing. */
const isRequest = begins(String.raw`${POLITE}|i|i['’]\w+|we|let['’]?s|make|add|show|remove|turn|try|tell|give|find|write|stop`)
/** The model puts a comma after a name that's called, and none in “Claude said”. */
const PAUSE = /^[,.:;!?]\s+(?!(?:who|which|and|or)\b)(?=\S)/i

/** Whether the word after the greeting is Claude being called, by what follows it. In doubt it isn't: then
 *  an answer with “@Claude” still does it, but a session that nobody wanted has begun. */
const isCalled = (greeting: string, name: string, rest: string): boolean => {
  if (name !== NAME) return !!greeting && !LIKE_AT.includes(greeting) && LIKE_IT.has(name) && (PAUSE.test(rest) || isPolite.test(rest))
  if (LIKE_AT.includes(greeting)) return isRequest.test(rest.replace(/^[,.:;!?]/, ''))
  if (greeting) return PAUSE.test(rest) || isRequest.test(rest)
  return (rest.startsWith(',') && PAUSE.test(rest)) || isPolite.test(rest)
}

/** The words with “@Claude” where somebody called it at the very start, or null if they didn't. */
export const withName = (heard: string): string | null => {
  const [start, greeting = '', name] = START.exec(heard) ?? []
  if (!start) return null
  const rest = heard.slice(start.length)
  return isCalled(greeting.toLowerCase(), name.toLowerCase(), rest) ? `@Claude${rest}` : null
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

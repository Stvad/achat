import type {ChatApi, OutgoingText} from '@/chat/api'

const NAME = 'claude'
/** What the model writes for it now and then. Most are words of their own, so they count only after a greeting. */
const LIKE_IT = new Set(['claud', 'klaude', 'klaud', 'cloude', 'cloud', 'clod', 'clot', 'clote', 'clude', 'clawed'])
const GREETINGS = 'hey|hi|hello|ok|okay|at'
/** What it writes for “at”. */
const LIKE_AT = ['add', 'but']

const START = new RegExp(String.raw`^(?:(${GREETINGS}|${LIKE_AT.join('|')})[,.!]?\s+)?([\p{L}\p{N}]+)(?=[\s,.:;!?])`, 'iu')
const begins = (before: string, words: string) => new RegExp(String.raw`^${before}\s+(?:${words})\b(?!['’])`, 'i')
const POLITE = String.raw`please(?=\s)|(?:can|could|would|will) you`
/** Words that can't go on after “Claude” when somebody talks about it: “Claude makes”, not “Claude make”. So
 *  not “put”, which is also the past, or “fix”, which is also a thing. */
const REQUEST = String.raw`${POLITE}|i (?:want|need|would)|i['’]d|we (?:want|need|should)|let['’]?s|make|add|show|remove|turn|try|tell|give|find|write|stop`
const isPolite = begins('', POLITE)
const isRequest = begins('', REQUEST)
/** The model puts a comma after a name that's called, and none in “Claude said”. */
const PAUSE = /^[,.:;!?]\s+(?!(?:who|which|and|or)\b)(?=\S)/i
/** But also in “Claude, by the way, has …”. After a pause, those other words are requests too. */
const isRequestAfterPause = begins('[,.:;!?]', String.raw`${REQUEST}|put|fix|change|build|move|help|look|check|use|do|don['’]t|rename|hide|open|explain|how|why|what|where`)

const HEDGE = String.raw`(?:(?:still|also|really|just|actually|definitely|do(?: not)?|don['’]t) ){0,3}`
/** As in “I still want”. Only after the name itself: “Okay cloud, we really need more storage”. */
const WISH = String.raw`(?:i ${HEDGE}think )?(?:i ${HEDGE}(?:want|need|would)|we ${HEDGE}(?:want|need|should|would)|(?:i|we)['’]d)`
const isWish = begins('', WISH)
const isWishAfterPause = begins('[,.:;!?]', WISH)

/** A few words before a comma that begin a sentence to Claude: “Claude, when I open it, nothing …”. */
const OPENS = /^,\s+(?:when|whenever|if|once|after|since|because|while|as soon as|on (?:my|the)|in the|right now|sometimes|so|i['’]m)\b[^,]*,\s+(?!(?:said|says|has|is|was|did|does|had|can|will|made|finished)\b)/iu
const wordsIn = (text: string) => text.match(/\S+/g)?.length ?? 0
/** Whether somebody talks to Claude at some length, whatever about: “Claude, the list of photos is …”. In “Claude, by
 *  the way, has …” a few words stand between commas, and short remarks can be about it as well. */
const isTalkedTo = (rest: string): boolean => {
  if (!rest.startsWith(',') || !PAUSE.test(rest)) return false
  const [, first, end] = /^,\s+([^,.;:!?]*)(.?)/su.exec(rest)!
  return wordsIn(rest.slice(1)) >= 7 && (end !== ',' || wordsIn(first) > 5 || OPENS.test(rest))
}

/** Whether the word after the greeting is Claude being called, by what follows it. In doubt it isn't: then
 *  an answer with “@Claude” still does it, but a session that nobody wanted has begun. */
const isCalled = (greeting: string, name: string, rest: string): boolean => {
  if (isRequestAfterPause.test(rest) && (name === NAME || (!!greeting && !LIKE_AT.includes(greeting) && LIKE_IT.has(name)))) return true
  if (LIKE_AT.includes(greeting)) return false
  if (name === NAME && (isWishAfterPause.test(rest) || isTalkedTo(rest) || (!!greeting && isWish.test(rest)))) return true
  if (name === NAME) return greeting ? PAUSE.test(rest) || isRequest.test(rest) : isPolite.test(rest)
  return !!greeting && LIKE_IT.has(name) && isPolite.test(rest)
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

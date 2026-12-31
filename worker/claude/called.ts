// Whether somebody calls Claude in a voice message, by what a program heard. What that rests on: docs/decisions/0005-voice-transcription.md.

/** The last ones are what the model writes for it now and then, and nobody begins a sentence with them. */
const NAMES = new Set(['claude', 'claud', 'klaude', 'klaud', 'cloude', 'clod', 'clote', 'clude'])
/** It also writes these, which are words of their own. So they count only with a request, or after a greeting. */
const LIKE_IT = new Set(['cloud', 'clot', 'clawed'])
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
/** Said before the sentence itself. */
const FILLER = /^(?:(?:um+|uh+|er+m?|so|well|ok(?:ay)?|hey|listen|sorry|maybe|perhaps|actually|also|just|now)\b(?!['’])[,.]?\s+)+/i
const DETERMINER = String.raw`(?:the|a|an|my|our|this|that|these|those|it|all|every|some|any|more|how|why)`
const SUBJECT = String.raw`(?:the|my|our|a|this|that|these|those|it|there|anybody|anyone|we|i|you)`
/** Without a pause, only what can't go on after “Claude” when somebody talks about it counts: it “makes”, “adds” and “fixed the search”.
 *  Some of these words are things, too, so they need more after them: “Claude change was merged”. */
const TELLS = new RegExp(String.raw`^(?:please|make|add|show|remove|turn|try|tell|give|find|write|bring|create|delete|keep|send|undo|revert|explain|allow|do(?: not)?|don['’]t`
  + String.raw`|(?:fix|change|build|move|check|use|open|hide|rename|update|replace|sort|test|stop) ${DETERMINER}|look (?:at|into|for)|help (?:me|us))\b(?!['’-])|^stop[.!]?$`, 'i')
const ASKS = new RegExp(String.raw`^(?:(?:can|could|would|will|did|have|are) you|(?:is|are) there (?:a|an|any|some)|is it|(?:do|should|could|can) ${SUBJECT}|why|how|what|where|when)\b`, 'i')
/** Only after a pause: “Claude does the dates every morning”. */
const ASKS_AFTER_PAUSE = new RegExp(String.raw`^(?:(?:is|are|was|does|did|has|have|will|would) ${SUBJECT}(?=\s+\w)|let|set)\b`, 'i')
/** The beginning of a sentence of its own. “I love it” asks for nothing, and in “Claude I think is right” it's about Claude. */
const BEGINS = new RegExp(String.raw`^(?:(?:the|my|our|this|that|these|those|there|it|nothing|something|some|every|all|if(?! (?:you ask|i remember|i['’]m right))|whenever|after|since|because|we|you)(?:['’](?:s|re|ve|ll|d))?`
  + String.raw`|i(?:['’](?:m|ve|d|ll))?(?!,)(?! (?:really |do |just )?(?:love|like|agree|appreciate|guess|believe|hope|trust|know|see|told|think,|think (?:is|was|has|had|can|did|does|will|made|would))))\s`, 'i')
/** Another name for it, which goes on after a comma that the model may not have heard: “Claude, the bot made this”. */
const IS_NAMED = /^(?:the|my|our|this|that)\s(?:\w+\s)?(?:ai|bot|assistant|robot|helper|model|one|guy|friend|buddy)\b/i
const PEOPLE = /^(?!I\b)\p{Lu}\p{L}+(?:,| and)\s/u
/** Whether what comes after the pause only says more of who is meant: “Claude, Ann and Bob are here”. */
const isMore = (sentence: string) => IS_NAMED.test(sentence) || PEOPLE.test(sentence)
const VERB = /\b(?:is|are|was|were|has|have|had|does|do|did|can|cannot|will|would|should|could|needs?|looks?)\b|n['’]t\b|\b(?:it|that|there|we|you|i)['’]/i
/** “Claude, my old friend, has finished”: a few words between commas that aren't a sentence. */
const isInserted = (sentence: string): boolean => {
  const [, first] = /^([^,.;:!?]*),/.exec(sentence) ?? []
  return first !== undefined && wordsIn(first) <= 5 && !OPENS.test(`, ${sentence}`) && (/^(?:if|when)/i.test(first) || !VERB.test(first))
}
/** Whether somebody talks to Claude at some length, whatever about: “Claude, the list of photos is …”. In “Claude, by
 *  the way, has …” a few words stand between commas, and short remarks can be about it as well. */
const isTalkedTo = (rest: string): boolean => {
  if (!rest.startsWith(',') || !PAUSE.test(rest)) return false
  const [, first, end] = /^,\s+([^,.;:!?]*)(.?)/su.exec(rest)!
  if (isMore(rest.slice(1).trimStart())) return false
  return wordsIn(rest.slice(1)) >= 7 && (end !== ',' || wordsIn(first) > 5 || OPENS.test(rest))
}

const GOOD = String.raw`(?:great|good|nice|perfect|awesome|cool|lovely|amazing|excellent|brilliant|fantastic|wonderful|beautiful|fine|better|quick|fast|helpful|the best|works?|worked|done|right|correct|all)`
/** Said to Claude, but nothing is asked. */
const IS_THANKS = new RegExp(String.raw`^(?!.*(?:n['’]t|\b(?:not|never|no|too|but|if|only|before|should|would|could)\b))(?:thanks?\b|thank you|well done|good (?:job|work)|${GOOD}[.!]*$|(?:that|this|it|you)(?:['’](?:s|re)| is| was| are| looks?| did)? (?:[\w'’]+ ){0,3}${GOOD}(?: \w+)?[.!]*$)`, 'i')

/** Whether somebody says something to Claude who doesn't greet it first. */
const isToldSomething = (rest: string): boolean => {
  const [, pause, said] = /^(,?)\s+(.*)$/su.exec(rest) ?? []
  if (!said) return false // another sign ends the sentence, and the next one can be about anything
  const sentence = said.replace(FILLER, '')
  if (IS_THANKS.test(sentence) || isMore(sentence) || (wordsIn(sentence) < 2 && !TELLS.test(sentence))) return false
  if (TELLS.test(sentence) || ASKS.test(sentence) || (pause && ASKS_AFTER_PAUSE.test(sentence))) return true
  return BEGINS.test(sentence) && !isInserted(sentence)
}

/** Whether the word after the greeting is Claude being called, by what follows it. In doubt it isn't: then
 *  an answer with “@Claude” still does it, but a session that nobody wanted has begun. */
const isCalled = (greeting: string, name: string, rest: string): boolean => {
  const [isName, isLikeIt] = [NAMES.has(name), LIKE_IT.has(name)]
  if (isRequestAfterPause.test(rest) && !LIKE_AT.includes(greeting) && (isName || isLikeIt)) return true
  if (LIKE_AT.includes(greeting)) return isName && isRequestAfterPause.test(rest)
  if (isLikeIt) return isPolite.test(rest)
  if (!isName) return false
  if (greeting) return PAUSE.test(rest) || isRequest.test(rest) || isWish.test(rest)
  return isPolite.test(rest) || isWishAfterPause.test(rest) || isTalkedTo(rest) || isToldSomething(rest)
}

/** What follows the name where somebody called Claude at the very start, or null if they didn't. */
export const afterName = (heard: string): string | null => {
  const [start, greeting = '', name] = START.exec(heard) ?? []
  if (!start) return null
  const rest = heard.slice(start.length)
  return isCalled(greeting.toLowerCase(), name.toLowerCase(), rest) ? rest : null
}

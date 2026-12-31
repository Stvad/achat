// Whether somebody calls Claude in a voice message, by what a program heard. What that rests on: docs/decisions/0005-voice-transcription.md.

/** The others are what the model writes for it now and then, and nobody begins a sentence with them. The last two are “Claude, um”. */
const NAMES = new Set(['claude', 'claud', 'klaude', 'klaud', 'cloude', 'clod', 'clote', 'clude', 'clawed', 'claudum', 'claudam'])
/** It also writes these, which are words of their own. So they count only with a request, or after a greeting. */
const LIKE_IT = new Set(['cloud', 'clot'])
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

const wordsIn = (text: string) => text.match(/\S+/g)?.length ?? 0
/** Said before the sentence itself. */
const FILLER = /^(?:(?:um+|uh+|er+m?|so|well(?! done)|ok(?:ay)?|hey|listen|sorry|like|maybe|perhaps|actually|also|just|now)\b(?!['’])[,.]?\s+)+/i
const SUBJECT = String.raw`(?:the|my|our|a|this|that|these|those|it|there|anybody|anyone|we|i|you)`
/** What can't go on after “Claude” when somebody talks about it: it “makes”, “adds” and “fixed the search”. Some of these words are things, too,
 *  so they need more after them: “Claude change was merged”. */
const TELLS = new RegExp(String.raw`^(?:please|make|add|show|remove|turn|try|tell|give|find|write|bring|create|delete|keep|send|undo|revert|explain|remind|allow|do(?: not)?|don['’]t`
  + String.raw`|(?:fix|change|build|move|check|use|open|hide|rename|update|replace|sort|test|stop) (?:the|a|an|my|our|this|that|these|those|it|all|every|some|any|more|how|why)`
  + String.raw`|look (?:at|into|for)|help (?:me|us))\b(?!['’-])|^stop[.!]?$`, 'i')
const ASKS = new RegExp(String.raw`^(?:(?:can|could|would|will|did|have|are) you|(?:is|are) there (?:a|an|any|some)|is it|(?:do|should|could|can|would) ${SUBJECT}|why|how|what|where|when)\b`, 'i')
/** The beginning of a sentence of its own. “I love it” asks for nothing, and in “Claude I think is right” it's about Claude. */
const BEGINS = new RegExp(String.raw`^(?:(?:the|my|our|this|that|these|those|there|it|nothing|something|some|every|all|if(?! (?:you ask|i remember|i['’]m right))|whenever|after|since|because|we|you)(?:['’](?:s|re|ve|ll|d))?`
  + String.raw`|i['’](?:m|ve|d|ll)|i(?! (?:really |do |just )?(?:love|like|agree|appreciate|guess|believe|hope|trust|know|see|told|think,|think (?:is|was|has|had|can|did|does|will|made|would))))\s`, 'i')
/** Goes on with a sentence about Claude, unless it's a question. */
const GOES_ON = new RegExp(String.raw`^(?:(?:has|had|is|was|does|did|can|will|won['’]t)\b(?! ${SUBJECT}\s+\S)|(?:who|which|and|or|as|said|says|made|\p{L}+ed)\b)`, 'iu')
/** Another name for it: “Claude, the bot made this”, with a second comma that the model may not have heard. */
const IS_NAMED = /^(?:the|my|our|this|that)\s(?:\w+\s)?(?:ai|bot|assistant|robot|helper|model|one|guy|friend|buddy)\b/i
const PEOPLE = /^(?!I\b)\p{Lu}\p{L}+(?:,| and)\s/u
/** Words before a comma that a sentence begins with: “when I open it, photos are missing”. */
const LEADS_ON = /^(?:when|whenever|if|once|after|since|because|while|as soon as|on|in|right now|sometimes)\b/i
const VERB = /\b(?:is|are|was|were|has|have|had|does|do|did|can|cannot|will|would|should|could|needs?|looks?)\b|n['’]t\b|\b(?:it|that|there|we|you|i)['’]/i
const GOOD = String.raw`(?:great|good|nice|perfect|awesome|cool|lovely|amazing|excellent|brilliant|fantastic|wonderful|beautiful|fine|better|quick|fast|helpful|the best|works?|worked|done|right|correct|all)`
/** Said to Claude, but nothing is asked. */
const IS_THANKS = new RegExp(String.raw`^(?!.*(?:n['’]t|\b(?:not|never|no|too|but|if|only|(?<!than )before|should|would|could)\b))(?:thanks?\b|thank you|cheers|well done|you['’]re (?:a|the)\b|good (?:job|work|morning)|${GOOD}[.!]*$`
  + String.raw`|(?:that|this|it|you)(?:['’](?:s|re)| is| was| are| looks?| did)? (?:[\w'’]+ ){0,3}${GOOD}(?: \w+){0,2}(?:[.!]+(?: \S+){0,2})?$)|^no (?:worries|problem|rush|hurry)\b`, 'i')

/** Whether what follows the name is said to Claude, though nobody greets it first. */
const isToldSomething = (rest: string): boolean => {
  const [, pause, said] = /^(,?)\s+(.*)$/su.exec(rest) ?? []
  if (!said) return false // another sign ends the sentence, and the next one can be about anything
  const whole = said.replace(FILLER, '')
  // A few words before a comma that aren't a sentence: “by the way, has finished”, “one more thing, the buttons overlap”.
  const [, aside, after] = /^([^,.;:!?]*),\s+(.*)$/su.exec(whole) ?? []
  const hasAside = aside !== undefined && wordsIn(aside) <= 5 && !VERB.test(aside)
  const sentence = hasAside ? after.replace(FILLER, '') : whole
  if ([whole, sentence].some(words => IS_NAMED.test(words) || PEOPLE.test(words)) || IS_THANKS.test(sentence)) return false
  if (TELLS.test(sentence)) return true
  if (wordsIn(sentence) < 2) return false
  if (ASKS.test(sentence) || BEGINS.test(sentence)) return true
  // After a pause, nearly everything is said to it.
  return !!pause && (!hasAside || LEADS_ON.test(aside)) && wordsIn(sentence) > 2 && !GOES_ON.test(sentence) && !/^i\s/i.test(sentence)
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
  return isPolite.test(rest) || isToldSomething(rest)
}

/** What follows the name where somebody called Claude at the very start, or null if they didn't. */
export const afterName = (heard: string): string | null => {
  const [start, greeting = '', name] = START.exec(heard) ?? []
  if (!start) return null
  const rest = heard.slice(start.length)
  return isCalled(greeting.toLowerCase(), name.toLowerCase(), rest) ? rest : null
}

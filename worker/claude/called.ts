// Whether somebody calls Claude in a voice message, by what a program heard. What that rests on: docs/decisions/0005-voice-transcription.md.

/** The others are what the model writes for it now and then, and nobody begins a sentence with them. The last two are “Claude, um”. */
const NAMES = new Set(['claude', 'claud', 'klaude', 'klaud', 'cloude', 'clod', 'clote', 'clude', 'clawed', 'claudum', 'claudam'])
/** It also writes these, which are words of their own. So they count only with a request after a pause, or with “please” or “can you”. */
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
const isRequestAfterPause = begins('[,.:;!?]', String.raw`${REQUEST}|put|fix|change|build|move|help|look|check|use|do|don['’]t(?! (?:worry|bother))|rename|hide|open|explain|how|why|what(?! a\b)|where`)

const HEDGE = String.raw`(?:(?:still|also|really|just|actually|definitely|do(?: not)?|don['’]t) )*`
/** As in “I still want”. Only after the name itself: “Okay cloud, we really need more storage”. */
const WISH = String.raw`(?:i ${HEDGE}think )?(?:i ${HEDGE}(?:want|need|would)|we ${HEDGE}(?:want|need|should|would)|(?:i|we)['’]d)`
const isWish = begins('', WISH)
const isWishAfterPause = begins('[,.:;!?]', WISH)

const wordsIn = (text: string) => text.match(/\S+/g)?.length ?? 0
/** Said before the sentence itself. */
const FILLER = /^(?:(?:um+|uh+|er+m?|so|well(?! done)|ok(?:ay)?|hey|listen|sorry|like|maybe|perhaps|actually|also|just|now)\b[,.]?\s+)+/i
/** Not “it”, which could be Claude: “Claude, does it even see the pictures?” */
const SUBJECT = String.raw`(?:the|my|our|a|this|that|these|those|there|we|i|you)`
/** What can't go on after “Claude” when somebody talks about it: it “makes”, “adds” and “fixed the search”. Some of these words are things, too,
 *  so they need more after them: “Claude change was merged”. */
const TELLS = new RegExp(String.raw`^(?:please|make|add|show|remove|turn|try|tell|give|take(?! (?:care|a break|it easy))|find|write|bring|create|delete|keep(?! it up)|send|undo|revert|restore|explain|translate|remind|allow|enable|disable|increase|reduce|get|ask|wait|go|do(?: not)?|don['’]t(?! (?:worry|bother))|have a look|let['’]s(?! (?:just )?(?:say|see|hope))`
  + String.raw`|(?:fix|change|build|move|check|use|open|hide|rename|update|replace|sort|test|stop|switch|save) (?:to|by|whether|if|the|a|an|my|our|this(?! (?:morning|week|month|time))|that(?! (?:we|you|i|they|went|came|made))|these|those|it|all|every|some|any|more|how|why)`
  + String.raw`|look (?:at|into|for)|help (?:me|us)|forget (?:what|the|about))\b(?!['’-])|^stop[.!]?$`, 'i')
const ASKS = new RegExp(String.raw`^(?:(?:can|could|would|will|did|have|are) you|(?:is|are) there (?:a|an|any|some)|(?:is|would) it (?:be )?(?:possible|okay|ok|hard|easy|(?:just|only) me|on purpose|normal)|any (?:chance|way)`
  + String.raw`|(?:do|should|could|can|would) ${SUBJECT}|(?:why|how|where|what(?! a\b)|when(?= (?:is|are|was|will|can|do|does|did)\b)))\b`, 'i')
/** What somebody wants or misses. Not all that begins with “I”: “Claude I know was right”, “Claude, I love it”. */
const LACKS = new RegExp(String.raw`^(?:(?:i|we) ${HEDGE}(?:think (?:i|we) ${HEDGE})?(?:want|need|would|should|can['’]t(?! believe)|cannot|could(?:n['’]t)?|get|lost|miss|wish|wonder|hate)|(?:i|we)['’]d|i ${HEDGE}(?:keep|have no)|i was wondering|i['’]m (?:thinking|missing|not (?:getting|seeing))|i['’]ve lost`
  + String.raw`|i don['’]t (?:see|have|understand|like|know,? maybe)|i think [^.]* (?:should|could|needs?)|you (?:said|forgot|broke|missed|should|could|can|need|didn['’]t))\b`, 'i')
/** “Claude this morning broke the search”. */
const IS_WHEN = /^(?:(?:this|that|these|those|every|some) (?:\w+ )?(?:morning|afternoon|evening|night|week|month|day|days|time|while)\b(?! (?:i|we|you|the|my|it)\b)|every (?:now|once)\b|all of a\b)/i
/** The beginning of a sentence of its own. “Claude that we had in spring” isn't one. */
const BEGINS = /^(?:(?:the|my|our|this|these|those|there|it|nothing|nobody|something|some|every(?:thing|one|body)?|all|a (?:bit|little)|(?:when|if|whenever) (?:i|we|my)(?! (?:asked|told|remember|underst\w+))|that(?! (?:we|i|you|they)\b))(?:['’](?:s|re|ll|d))?)\s/i
const DOES = String.raw`(?:says|makes|thinks|wants|needs|takes|knows|gets|goes|\w+ed|said|made|broke|built|wrote|went|got|gave|came|found|forgot|told|thought|knew|ran)`
/** Goes on with a sentence about Claude, unless it's a question. */
const GOES_ON = new RegExp(String.raw`^(?:(?:(?:has|had|is|was|does|did|can|will|would|could|should|might)(?:n['’]t)?|won['’]t)\b(?! ${SUBJECT}\s+\S)|(?:who|which|what a|and(?! (?:i|we)\b)|or|as|(?:(?:also|still|just|really|never|always|probably|apparently) )*${DOES})\b)`, 'i')
/** Another name for it: “Claude, the bot made this”, with a second comma that the model may not have heard. Not “Claude, the bot messages are …”. */
const IS_NAMED = new RegExp(String.raw`^(?:the|my|our|this|that) (?:\w+ )?(?:ai|bot|assistant|robot|helper|model|one|guy|friend|buddy)(?:[,.]|$| (?:who|that|which|in|from|is|was|has|can|did|does|will|${DOES})\b)|^that['’]s (?:the one|one|what|who|it)\b`, 'i')
/** Other things of that name. */
const IS_PRODUCT = /^(?:Code|Opus|Sonnet|Haiku|Pro|Max|AI|Desktop)\b/
const PEOPLE = /^(?!I\b)[A-Z]\S*?(?:,| and(?! I\b))\s/
const VERB = /\b(?:is|are|was|were|has|have|had|does|do|did|can|cannot|will|would|should|could|needs?|looks?)\b|n['’]t\b|\b(?:it|that|there|we|you|i)['’]/i
/** Words before a comma that a sentence begins with: “when I open it, photos are missing”. */
const LEADS_ON = /^(?:when|whenever|if|once|before|after|since|because|while|as soon as|on|in|right now|sometimes)\b/i
const IS_THING = /^\S+ (?:is|are|was|were|isn['’]t|aren['’]t|don['’]t|doesn['’]t|won['’]t|keeps?|comes?)\b/i
const GOOD = String.raw`(?:great|good|nice|perfect|awesome|cool|lovely|amazing|excellent|brilliant|fantastic|wonderful|beautiful|fine|better|quick|fast|helpful|funny|hilarious|cute|gorgeous|fixed|working|the best|works?|worked|done|right|correct|all)`
/** Said to Claude, but nothing is asked. */
const IS_THANKS = new RegExp(String.raw`^(?!.*(?:n['’]t|\b(?:not|never|no|too|but|if|only|(?<!than )before|should|would|could|broken|wrong|missing|slow|gone|bug)\b))(?:thanks?\b|thank you|cheers|well done|you (?:were|are) right|good (?:job|work|morning)|${GOOD}[.!]*$`
  + String.raw`|(?:that|this|it|you|(?:the|my) (?:\w+ ){0,2}\w+)(?:['’](?:s|re)| is| was| are| looks?| did)? (?:[\w'’]+ ){0,3}${GOOD}(?: \w+){0,2}[.!]*$|.*\b(?:works? (?:\w+ )?well|thanks|glad|happy|cheers)\b)`
  + String.raw`|^(?:no (?:worries|problem|need|hurry)|don['’]t worry|nice (?:work|job|one)|happy (?:new|birthday)|merry|congrat\w+|welcome|see you|keep it up|take (?:care|a break|it easy)|forget it|let['’]s (?:just )?(?:say|see|hope)|it['’]s (?:all good|okay|fine))\b`, 'i')

/** “I have a problem with the photos. Can you …”: how such a message begins, and how it goes on. */
const IS_STORY = /^(?:(?:[Ii]|[Ww]e|[Yy]ou|[Ii]f|[Ff]or|[Oo]n|[Ii]n|[Ww]ith)\b|[A-Z])/
const ASKS_LATER = new RegExp(String.raw`[.?!]\s+(?:${POLITE})\b`, 'i')

/** Whether what follows the name is said to Claude, though nobody greets it first. */
const isToldSomething = (rest: string): boolean => {
  const [, pause, said] = /^(,?)\s+(.*)$/su.exec(rest) ?? []
  if (!said) return false // another sign ends the sentence, and the next one can be about anything
  const whole = said.replace(FILLER, '')
  if (TELLS.test(whole)) return true
  if ([IS_NAMED, IS_PRODUCT, IS_WHEN, PEOPLE].some(about => about.test(whole))) return false
  if (ASKS.test(whole) || LACKS.test(whole) || (IS_STORY.test(whole) && ASKS_LATER.test(whole))) return true
  if (IS_THANKS.test(whole)) return false
  // What stands before a comma can be put in: “by the way, has finished”. Then the rest has to be a sentence, too.
  const [, first = '', after = ''] = /^([^,.;:!?]*),\s+(.*)$/su.exec(whole) ?? []
  if (LEADS_ON.test(first) || (pause && first && wordsIn(first) <= 5 && !VERB.test(first))) {
    const sentence = after.replace(FILLER, '')
    if (pause && wordsIn(first) > 5) return !GOES_ON.test(sentence)
    return ![IS_THANKS, IS_NAMED].some(not => not.test(sentence)) && [TELLS, ASKS, LACKS, BEGINS, ...(LEADS_ON.test(first) ? [IS_THING] : [])].some(start => start.test(sentence))
  }
  // After a pause, nearly everything is said to it. A few words that begin with “I” often ask for nothing.
  return BEGINS.test(whole) || (!!pause && wordsIn(whole) > (/^(?:i|we|you|if)\b/i.test(whole) ? 6 : 2) && !GOES_ON.test(whole))
}

/** Whether the word after the greeting is Claude being called, by what follows it. In doubt it isn't: then
 *  an answer with “@Claude” still does it, but a session that nobody wanted has begun. */
const isCalled = (greeting: string, name: string, rest: string): boolean => {
  const isName = NAMES.has(name)
  if (!isName && !LIKE_IT.has(name)) return false
  if (isRequestAfterPause.test(rest)) return isName || !LIKE_AT.includes(greeting)
  if (LIKE_AT.includes(greeting)) return false
  if (isPolite.test(rest)) return true
  return isName && (isWishAfterPause.test(rest) || (!!greeting && ((PAUSE.test(rest) && !IS_THANKS.test(rest.slice(1).trimStart())) || isRequest.test(rest) || isWish.test(rest))) || isToldSomething(rest))
}

/** What follows the name where somebody called Claude at the very start, or null if they didn't. */
export const afterName = (heard: string): string | null => {
  const [start, greeting = '', name] = START.exec(heard) ?? []
  if (!start) return null
  const rest = heard.slice(start.length)
  return isCalled(greeting.toLowerCase(), name.toLowerCase(), rest) ? rest : null
}

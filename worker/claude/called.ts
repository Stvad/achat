// Whether somebody calls Claude in a voice message, by what a program heard. In the chat where this is asked, nearly everything that begins with
// its name is said to it. A request that isn't heard annoys each time, and “stop” ends a session that nobody wanted. So whatever isn't surely
// something else is a call. What that rests on: docs/decisions/0005-voice-transcription.md.

/** The others are what the model writes for it now and then. The last two are “Claude, um”. */
const NAMES = 'claude|claud|klaude|klaud|cloude|clod|clote|clude|clawed|claudum|claudam'
const GREETINGS = 'hey|hi|hello|ok|okay|at|so|well|good morning|good evening'
const CALLS = new RegExp(String.raw`^(?:(?:${GREETINGS})[,.!]?\s+)?(?:${NAMES})[,.:;!?]*(?=\s)`, 'i')
/** “Cloud” is a word of its own, and “Add Claude” can be meant. So these take a request: “Cloud, make …”, “Add Claude, show …” for “at Claude”. */
const MAY_CALL = new RegExp(String.raw`^(?:(?:(?:${GREETINGS})[,.!]?\s+)?(?:cloud|clot)|(?:add|but)[,.!]?\s+(?:${NAMES}))(?=[,.:;!?]\s+(?:please\s|i want|make|add|show|remove|change|fix|put|stop|why|how)\b|[,.:;!?]?\s+(?:please\s|(?:can|could) you\b))[,.:;!?]*`, 'i')

const PAST = String.raw`(?:made|said|went|got|took|came|had|broke|wrote|gave|found|told|knew|thought|built|kept|lost|ran|sent|spent|forgot|heard|meant|saw|won|undid|(?:mis)?understood|[a-z]+[^e\W]ed)`
/** Any word with an “s” at its end, but not what people have in a chat: “Claude photos load slowly”. */
const PRESENT = String.raw`(?!(?:this|its|was|has|does|thanks|cheers|photos|pictures|videos|messages|notifications|settings|stickers|polls|reactions|links|names|colou?rs|threads|chats|emojis|buttons|lots|less|yes|unless|sometimes)\b)[a-z]+[^s\W]s(?!\s+(?:are|were|have|do|aren['’]t|don['’]t)\b)`
/** “Claude can do that”, but not the questions “Claude can you …” and “Claude is there …”. */
const HELPER = String.raw`(?:(?:is|was|has|does|did|can|could|will|would|should|may|might|must)(?:n['’]t)?(?!\s+(?:[A-Z]|people|(?:the|my|our|your|any\w*|some\w*|every\w*|this|that|these|those|there|it|we|I|you|\w+s)\b))|(?:did|does|has) it)`
const GOES_ON = String.raw`(?:(?:also|just|still|already|even|never|always|almost|[a-z]+ly)\s+)*(?:${PAST}|${PRESENT}|${HELPER})\b`
/** Says something about Claude: “fixed the search”, “still has …”, “and Ann …”. Nobody pauses before that, so not after a comma. */
const IS_ABOUT = new RegExp(String.raw`^(?:${GOES_ON}|(?:and (?!also|please|make)|or|again|being|at least)\b)`)
/** The same after a few words between commas: “by the way, has …”. Not a question: “in dark mode, is there …?” */
const GOES_ON_LATER = new RegExp(String.raw`^[^,.?!]{1,40},\s+(?![^.!]*\?)${GOES_ON}`)
/** Other things of that name. */
const IS_OTHER = /^(?:Code|Opus|Sonnet|Haiku|Pro|Max|AI|Desktop)\b/

const PRAISE = 'cheers|great|good|nice|perfect|awesome|cool|wow|lovely|amazing|excellent|brilliant|beautiful|gorgeous|funny|hilarious|impressed|happy|welcome|sorry|love|loves|like (?:it|this|that)|the best|a star|see you|keep it up|well done|much better|works? (?:well|fine|now)|you were right|mind(?! the)|worries|worry'
/** In what somebody wants or misses, also if there's praise in it. */
const WANTS = String.raw`\?|let['’]s|now do|go ahead|n['’]t\b(?! worry)|['’]d\b|\b(?:not|no(?! worries)|nothing|never(?! mind)|too(?= \w)|but|if|more|only|again|please|can|could|should|would|want|need|make|change|add|fix|find|show|try|bring|put|merge|next|instead|wrong|missing|broken|slow|gone|lost|stuck|weird)\b`
const IS_THANKS = new RegExp(String.raw`^(?!.*(?:${WANTS}))(?:(?:that|this|it|you|the|my|i|we|no|never|don|so|well|oh|now|ha\w*|very|really|all|\w+['’]\w+)\b.*\s)?(?:${PRAISE})\b|^(?:(?:okay|oh|ah|well|now),? )*(?:thanks|thank you)\b(?!.*(?:\?|let['’]s|\b(?:please|but|can you|could you|now do|make|next)\b))`, 'i')

/** What follows the name where somebody called Claude at the very start, or null if they didn't. */
export const afterName = (heard: string): string | null => {
  const [start] = CALLS.exec(heard) ?? MAY_CALL.exec(heard) ?? []
  if (!start) return null
  const words = heard.slice(start.length).trim()
  const hasPause = /\W$/.test(start)
  return !words || (!hasPause && IS_ABOUT.test(words)) || GOES_ON_LATER.test(words) || IS_OTHER.test(words) || IS_THANKS.test(words) ? null : words
}

/** Whether that's all that somebody says: people don't say it as short as they write it. */
export const saysStop = (words: string): boolean => /^(?:(?:no|um|please|okay|now)[,.]?\s+)*stop(?:[,.]?\s+(?:it|that|now|please))*[\s,.!]*$/i.test(words)

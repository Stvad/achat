// From a message to a running session.
import {beginningOf} from '../../shared/extension'
import {MOST_READ} from '../../shared/workshop'
import {afterName, saysStop} from './called'
import {mayAsk, mention, say, tellAsker, threadOf, type Desk} from './desk'
import {fields, Refusal, type MatrixEvent} from './matrix'
import {codeIn, hasFile, missingIn, picturesIn, readFiles, withOthers} from './pictures'
import {extensionOf, hasLink, isVoice, linkedMessages, markSpoken, mayHaveExtension, ownTextOf, readRequest, seenText, type Request} from './request'
import {A_LINK, A_PICTURE, BY_A_FRIEND, BY_ANOTHER, NOT_ALL, OTHERS_WORDS, type Run, type Runs} from './runs'
import {ANSWER_IT, createKey, filesBy, isListening, isPending, isStop, isUnstopped, mayCallAgain, stop} from './talk'
import {quote} from './words'

const MINUTE = 60 * 1000
/** With more characters than 65,536, no session starts (https://platform.claude.com/docs/en/api/claude-code/routines-fire). */
const MOST_IN_ALL = 65_000
/** What's left of a text for which there's no room. */
const SHORT = 500
/** How much of each text a session starts with, until it all fits: of earlier requests, of what this one refers to or answers, and of itself. */
const ROOM = [[Infinity, Infinity, Infinity], [SHORT, Infinity, Infinity], [SHORT, 8000, Infinity], [SHORT, SHORT, Infinity], [100, SHORT, 8000], [100, 100, 1000]]
/** What's kept free for what was said there, if there's that much: the code of an extension, and some words. */
const FOR_TALK = 24_000
/** Of what others said there, and at most half of what's left. Apart, so that they can't crowd out the rest. */
const MAX_ASIDE = 8_000

const shorten = (text: string, most: number): string => (text.length > most ? `${beginningOf(text, most)}…` : text)
const shortened = <Words extends {text: string; refers_to?: string[]}>(words: Words): Words =>
  ({...words, text: shorten(words.text, SHORT), ...(words.refers_to && {refers_to: words.refers_to.map(text => shorten(text, SHORT))})})
const encode = (value: unknown): string => JSON.stringify(value, null, 2).replaceAll('<', '\\u003c')
/** A question stands at the end. */
const shortenStart = (text: string, most: number): string => (text.length > most ? `…${[...text].slice(-most).join('')}` : text)
/** Of something that was said, as deep in there as it will be. */
const lengthOf = (words: unknown): number => encode([[[[words]]]]).length

/** What the session gets. JSON without `<`, so that no message can pretend to be another part of it,
 *  or to end the block that Anthropic puts around it.
 *  Its instructions explain the fields (worker/claude/task-prompt.md). */
const writeBrief = async (runs: Runs, owner: string, run: Run, referred: string[], key: string, goingOn?: {pull_request: number; now: string}): Promise<{brief: string; hasAsides: boolean}> => {
  const inThread = await runs.inThread(run.thread_id)
  const earlier = inThread.slice(0, inThread.findIndex(({id}) => id === run.id)) // later ones have sessions of their own
  const filesOf = filesBy(await runs.files(run.thread_id))
  const said = await Promise.all([...earlier, ...goingOn ? [run] : []].map(each => runs.conversation(each, run.asker, owner)))
  const newest = said.flat().reverse()
  type Said = (typeof newest)[number]
  const fits = new Map<Said, Said['words']>()
  const saidSince = (i: number) => said[i].flatMap(each => fits.get(each) ?? [])
  const write = ([ofEarlier, ofReferred, ofRequest]: number[]) => encode({
    chat_key: key, // first, because the hook in the session takes the first one it finds
    request_id: run.id,
    request: shorten(run.request, ofRequest),
    refers_to: referred.filter(Boolean).map(text => shorten(text, ofReferred)),
    ...(run.question !== null && {answers_question: shortenStart(run.question, ofReferred)}),
    ...filesOf(run.event_id),
    earlier_requests_in_this_thread: earlier.map(({request, asker, state, pull_number: pull, event_id: event}, i) => ({request: shorten(request, ofEarlier), asked_by: asker === run.asker ? 'they' : asker === owner ? 'the owner' : 'somebody else', ...filesOf(event), state, pull_request: pull, said_since: saidSince(i)})),
    ...(goingOn && {go_on: {...goingOn, said_since: saidSince(earlier.length)}}),
  })
  const forTalk = Math.min(FOR_TALK, newest.reduce((sum, {words}) => sum + lengthOf(words), 0))
  const room = ROOM.find(each => write(each).length <= MOST_IN_ALL - forTalk) ?? ROOM.at(-1)!
  let left = MOST_IN_ALL - write(room).length
  let leftForAsides = Math.min(MAX_ASIDE, left / 2)
  let isFull = false
  // The latest matters most. A long one is shortened, so that it doesn't take the place of all before it.
  for (const each of newest) {
    const {isAside, words} = each
    const isOthers = isAside && words.who === 'somebody else'
    if (isFull && !isOthers) continue
    const most = isOthers ? Math.min(leftForAsides, left) : left
    const fitting = [words, shortened(words)].find(version => lengthOf(version) <= most)
    if (fitting) {
      fits.set(each, fitting)
      left -= lengthOf(fitting)
      if (isOthers) leftForAsides -= lengthOf(fitting)
    } else if (!isOthers) isFull = true // one of the others' mustn't take what was said before it along
  }
  const brief = write(room)
  return {brief, hasAsides: newest.some(({isAside}) => isAside)}
}

const start = async ({builder, runs, settings}: Desk, run: Run, referred: string[]): Promise<Run> => {
  const {key, hash} = await createKey()
  run = await runs.update(run, {key_hash: hash}) // before the session is there to use it
  const {brief, hasAsides} = await writeBrief(runs, settings.owner, run, referred, key)
  if (hasAsides) await runs.waitBecause(run, OTHERS_WORDS) // one may have come after `read`
  const outcome = await builder.start(brief)
  if (outcome.started === 'unknown') return runs.update(run, {state: 'working'})
  return runs.update(run, outcome.started ? {state: 'working', session_url: outcome.sessionUrl} : {state: 'failed', problem: outcome.problem})
}

const QUOTED = 'What’s quoted here are the session’s own words, which I haven’t checked.'

const answerFor = ({state, problem, session_url: sessionUrl}: Run, isFirst: boolean): string => {
  if (state === 'failed') return `I couldn’t start: ${problem}`
  if (!sessionUrl) return `I don’t know whether anyone is working on this: I tried to start, but got no clear answer. If no pull request shows up here in an hour, please ask again. ${QUOTED}`
  return `On it, in a new session${isFirst ? '' : ' that knows what was said here before'}. You can watch here: ${sessionUrl}\nWrite in this thread to add or ask something, or “stop” to stop me. I’ll say so here when there’s something to look at.\n${QUOTED}`
}

/** Gives the first answer, unless that has happened, and returns the run as it is then. Safe to repeat. */
export const answer = async (desk: Desk, run: Run, note = ''): Promise<Run> => {
  if (run.answered_at !== null) return run
  if (run.state === 'starting') {
    // Whoever claimed it is still at it, or was cut off after perhaps starting a session.
    if (desk.now - run.created_at < 5 * MINUTE) return run
    run = await desk.runs.update(run, {state: 'working'})
  }
  const isFirst = (await desk.runs.inThread(run.thread_id))[0].id === run.id
  await tellAsker(desk, run, 'answer', answerFor(run, isFirst) + note)
  return desk.runs.update(run, {answered_at: desk.now})
}

/** Instead of words, when we can't be sure what people see. */
const UNSURE = '(a message that apps may show in different ways, so what it says isn’t passed on)'

/** Nobody sees what was deleted, though a server may still have its last edit, nor an edit as a message of its own. */
const isShown = ({original}: MatrixEvent) => original.msgtype !== undefined && fields(original['m.relates_to']).rel_type !== 'm.replace'
const ifThere = (error: unknown) => {
  if (error instanceof Refusal) return null // somebody can link to anything
  throw error
}
/** What a message says, and the addresses of the extensions that it has as files. `mark` says whose words these are. */
interface Told {
  mark?: string
  text: string
  brings: readonly string[]
  /** Apps may show it in different ways. */
  isUnclear?: boolean
}
/** The numbers of its files come before its words: a long text loses its end on the way. */
const worded = (told: readonly Told[], numbers: ReadonlyMap<string, number>): string[] => told.map(({mark = '', text, brings}) => {
  const all = inLines(codeIn(brings.flatMap(url => numbers.get(url) ?? [])), text)
  return all && mark + all
}).filter(Boolean)
const extensionsOf = (messages: readonly MatrixEvent[]) => messages.flatMap(({content}) => extensionOf(content)?.url ?? [])
/** Of the texts of all that one links to, only as much as of one message: the session gets only so much in all. */
const withinOne = (told: Told[]): Told[] => {
  let left = MOST_READ
  return told.map(({text, ...rest}) => {
    const beginning = beginningOf(text, left)
    left -= [...beginning].length
    return {text: beginning.length < text.length ? `${beginning}…` : text, ...rest}
  })
}

/** What the asker answers, continues or links to, as people see it: what's linked comes first, because the last is what “that” means.
 *  `isClear` is false if what's answered may differ between apps.
 *  `others`: files that were sent together with `event`. `self`: the request that they're for, if it's there already.
 *  `unmarked`: whose words are the asker's or the owner's, where the session knows them as such. */
const read = async ({matrix, runs, settings}: Desk, event: MatrixEvent, thread: string, ids: string[], others: MatrixEvent[] = [], self: Run | null = null, unmarked = [event.sender]) => {
  const links = linkedMessages(event.content, settings.claude, settings.room).filter(id => id !== event.id && !ids.includes(id))
  const [linked, answered] = (await Promise.all([Promise.all(links.map(id => matrix.event(id).catch(ifThere))), Promise.all(ids.map(id => matrix.event(id)))]))
    .map(found => found.filter(other => other !== null).filter(isShown))
  const messages = [...linked, ...answered]
  // Claude's own say the same in both versions, the addresses of links included.
  const textIn = (message: MatrixEvent): Told => {
    const {type, sender, content} = message
    if (type !== 'm.room.message') return {text: '', brings: []}
    const text = sender === settings.claude ? ownTextOf(content) : seenText(content, settings.claude)
    // Whoever asks can point at anything, and must not pass for having said it.
    const mark = [...unmarked, settings.claude].includes(sender) ? '' : BY_ANOTHER
    return {mark, text: text === null ? UNSURE : text && markSpoken(message, text), brings: extensionsOf([message]), isUnclear: text === null}
  }
  const answeredTexts = answered.map(textIn)
  const texts = [...withinOne(linked.map(textIn)), ...answeredTexts]
  // Claude's own messages quote pull requests, so what came into the thread they're in counts as well. And
  // about one that nobody asked for here, there's no telling whose words are in it.
  const own = messages.filter(({sender}) => sender === settings.claude)
  const quoted = await Promise.all(own.map(message => runs.inThread(threadOf(message))))
  const isElsewhere = own.some(message => threadOf(message) === message.id) // only those are outside of threads
  const files = [...others, event, ...messages].filter(hasFile)
  const {pictures, extensions, note} = readFiles(files, others.length)
  const before = [...await runs.inThread(thread), ...quoted.flat()]
  const missing = missingIn(files.filter(({id}) => !before.some(({event_id: asked}) => asked === id))) // those say it themselves
  const byPeople = [...others, event, ...messages].filter(({sender}) => sender !== settings.claude)
  const bringsOthersWords = isElsewhere || extensions.length > 0 || byPeople.some(({sender, content}) => sender !== event.sender || mayHaveExtension(content, settings.claude))
    || (await runs.files(thread)).some(({hash}) => hash !== null) // that an earlier session left, too
    || before.some(({asker, look_because: because}) => asker !== event.sender || because === OTHERS_WORDS)
    || await runs.wereReviewed(before.map(({id}) => id).filter(id => id !== self?.id))
  const bringsLink = byPeople.some(({content}) => hasLink(content, settings.claude)) || before.some(({look_because: because}) => because === A_LINK)
  const bringsPicture = pictures.length > 0 || before.some(({look_because: because}) => because === A_PICTURE)
  return {
    texts, isClear: !answeredTexts.some(({isUnclear}) => isUnclear), passed: [...pictures.map(url => ({url, hash: null})), ...extensions], said: picturesIn(pictures.length), brings: extensionsOf([...others, event]), note, missing,
    lookBecause: bringsOthersWords ? OTHERS_WORDS : bringsLink ? A_LINK : bringsPicture ? A_PICTURE : missing ? NOT_ALL : null,
  }
}

const inLines = (...parts: string[]) => parts.filter(Boolean).join('\n')

const UNCLEAR = 'Please ask again as plain text, without formatting, and not as an answer to another message. Apps may show this message, or one it refers to, in different ways, so I can’t be sure that I read what you see.'

/** Hands a message to the session at work in its thread. False if that has just ended, or was told to stop. */
const passOn = async (desk: Desk, run: Run, event: MatrixEvent, {text, thread, answers}: Request, others: MatrixEvent[]): Promise<boolean> => {
  const {runs, proposals, now} = desk
  const reply = (occasion: string, words: string) => say(desk, thread, `${occasion}-${event.id}`, words, [event.sender])
  // The session got the thread's first message when it started.
  const {texts, isClear, passed, said, brings, lookBecause, note, missing} = await read(desk, event, thread, answers === null || answers === thread ? [] : [answers], others, run, [run.asker, desk.settings.owner])
  if (text === null || !isClear) {
    await reply('refusal', UNCLEAR)
    return true
  }
  if (note) await reply('note', note)
  const about = inLines(markSpoken(event, text), said, missing)
  if (!about && !brings.length) return true
  if (lookBecause) await runs.waitBecause(run, lookBecause) // before the session can get them
  const numbers = await runs.addFiles(thread, event.id, passed)
  const [words] = worded([{text: about, brings}], numbers)
  const isAdded = await runs.addFollowUp(run, {event_id: event.id, sender: event.sender, text: words, refers_to: JSON.stringify(worded(texts, numbers)), written_at: event.sentAt, from_achat: 0})
  if (isAdded) await proposals.freshen(run.id, now)
  return isAdded
}

/** Something that's by somebody else than who asked or the owner, or said to another person. The session at work there
 *  gets it, or else the next one. The change then waits for the owner.
 *  `maySteer`: whoever could ask for it themselves. `keeps`: whether it's kept for the next session if none is there.
 *  False if it isn't, and none has got it. */
const overhear = async (desk: Desk, latest: Run, running: Run | undefined, event: MatrixEvent, {text, thread, answers}: Request, others: MatrixEvent[], maySteer: boolean, keeps = true): Promise<boolean> => {
  const {runs, now} = desk
  const known = [(running ?? latest).asker, desk.settings.owner]
  if (known.includes(event.sender) && !maySteer) return true // they asked, and aren't invited any more
  const mark = known.includes(event.sender) ? '' : maySteer ? BY_A_FRIEND : BY_ANOTHER
  const {texts, isClear, passed, said: withIt, brings, missing} = await read(desk, event, thread, answers === null ? [] : [answers], others, null, known)
  // They asked for nothing, so nobody bothers them about what's missing.
  const about = inLines(text === null || !isClear ? UNSURE : markSpoken(event, text), withIt, missing)
  if (!about && !brings.length) return true
  if (running) await runs.waitBecause(running, OTHERS_WORDS) // before the session can get any of it
  const numbers = await runs.addFiles(thread, event.id, passed)
  const [said] = worded([{text: about, brings}], numbers)
  const words = {
    event_id: event.id, sender: event.sender, written_at: event.sentAt, from_achat: 0, is_aside: 1,
    text: mark + said, refers_to: JSON.stringify(worded(texts, numbers)),
  }
  if (running && await runs.addFollowUp(running, words)) return true
  if (keeps) await runs.keepAside(running ?? latest, words, now) // the one that it's marked for
  return keeps
}

/** Writing in an earlier task's thread, or answering any message of it from the room, goes on with that
 *  one. Its messages include those that went on with it from the room, and what's under them. */
const resuming = async ({matrix, runs}: Desk, event: MatrixEvent, request: Request): Promise<Request> => {
  const isInRoom = request.thread === event.id
  const answered = isInRoom && request.answers !== null ? await matrix.event(request.answers) : null
  const root = isInRoom ? answered && threadOf(answered) : request.thread
  if (!root) return request
  const thread = (await runs.inThread(root)).length ? root : await runs.threadBy(root)
  // A new session gets the thread's first message, too.
  return thread ? {...request, thread, refersTo: [...new Set([thread, ...request.refersTo])]} : request
}

/** Has a new session go on with a request whose session has ended: with the same branch, pull request and
 *  thread. Who has to approve it stays the same, unless a message was edited and has a link now.
 *  `others`: somebody else's words that `now` is about. */
export const goOn = async (desk: Desk, run: Run, pull: number, now: string, others: string[] = []): Promise<{problem?: string; sessionUrl?: string}> => {
  const {matrix, runs, builder, settings} = desk
  const event = await matrix.event(run.event_id)
  // Its words may have been changed since, and call nobody now.
  const request = event && readRequest(event, settings.claude)
  const {texts, lookBecause} = event && request ? await read(desk, event, run.thread_id, (await withOthers(desk, event, request)).request.refersTo, [], run) : {texts: [], lookBecause: null}
  if (lookBecause) await runs.waitBecause(run, lookBecause) // before the session can get them
  const {key, hash} = await createKey()
  const intro = `This request has been worked on already, by a session that is gone. Its pull request is #${pull}, from the branch claude/ask-${run.id}. Don’t start over: check out that branch as it is on GitHub, and read the pull request’s description and changes. Then: `
  // Before taking over: if this failed after it, the request would count as being worked on, with no session there.
  const {brief, hasAsides} = await writeBrief(runs, settings.owner, run, [...worded(texts, await runs.numbersOf(run.event_id)), ...others], key, {pull_request: pull, now: intro + now})
  if (hasAsides) await runs.waitBecause(run, OTHERS_WORDS)
  const again = await runs.takeOver(run, hash, desk.now)
  if (!again) return {} // whoever was faster deals with it
  const outcome = await builder.start(brief)
  // The one before may only have been silent.
  if (outcome.started === false) await runs.update(again, {key_hash: run.key_hash, restarted_at: run.restarted_at, ended_at: run.ended_at})
  // It has started, so a failure from here on mustn't have another one started.
  if (outcome.started === true) await runs.update(again, {session_url: outcome.sessionUrl}).catch(error => console.error('Where the session is couldn’t be noted', error))
  return outcome.started === false ? {problem: outcome.problem} : outcome.started === true ? {sessionUrl: outcome.sessionUrl} : {}
}

/** The session that a message in the thread is for. With @Claude it's about the latest task there, not about an older one
 *  that is being repaired. A silent one is waited for only if nobody has gone on after it. */
const whoIsThere = (runs: Run[], addressed: boolean, now: number): Run | undefined =>
  runs.findLast((run, i) => (isListening(run, now) && !(addressed && run.restarted_at !== null && i < runs.length - 1)) || (!addressed && mayCallAgain(run, now) && runs.slice(i + 1).every(({state}) => state === 'failed')))
/** An answer is for the session that asked. While that waits for one it calls all the time, so if it's silent, it's gone. */
const whoAsked = (runs: Run[], id: string, now: number): Run | undefined => runs.find(run => run.id === id && isListening(run, now))

export const ask = async (desk: Desk, event: MatrixEvent, asked: Request): Promise<void> => {
  const {settings, matrix, runs, now} = desk
  const {request: whole, others} = await withOthers(desk, event, asked)
  const request = await resuming(desk, event, whole)
  const {addressed, answers, thread, text} = request
  const refuse = async (why: string, occasion = 'refusal'): Promise<void> => void await say(desk, thread, `${occasion}-${event.id}`, why, [event.sender])
  const owner = event.sender === settings.owner
  // Only those that were asked for before this was written: anyone can have us look at an old message again. The
  // clock of the asker's homeserver may be ahead, but nobody asked after we heard of it.
  const history = await runs.inThread(thread)
  const earlier = history.filter(run => Math.min(run.asked_at ?? run.created_at, run.created_at) <= event.sentAt)
  const latest = earlier.findLast(({state}) => state !== 'failed')
  if (!latest && !addressed) return
  const isBy = (run: Run | undefined) => owner || run?.asker === event.sender
  const isInvited = await mayAsk(desk, event.sender, event.sentAt)
  /** Whether they can have a new session start here, whoever asked before. It counts as their own request. */
  const mayStart = addressed && isInvited
  const there = whoIsThere(earlier, mayStart, now)
  // Only what was written after it can answer it, also if somebody has us look at an old message again.
  /** What's said after the name in a voice message. Null if nobody said it, or wrote “@Claude” instead. */
  const spoken = isVoice(event) && text !== null ? afterName(text) : null
  // Whoever speaks says the name before an answer, too. To write “@Claude”, somebody has to mean something new.
  let question = (addressed && spoken === null) || !isBy(latest) ? null : await runs.openQuestion(thread, event.sentAt)
  const isOpen = question !== null || earlier.some(run => run.ended_at === null || isPending(run))
  const saysToStop = text !== null && (isVoice(event) ? saysStop(spoken ?? text) || isStop(text, true) : isStop(text, addressed))
  const answered = addressed || answers === null ? null : await matrix.event(answers)
  const isToAnother = answered !== null && ![event.sender, settings.claude].includes(answered.sender)
  // Several people may have asked in one thread. What counts is whose session would get this, and if it's an answer or a “stop”, whose it's for.
  const isTheirs = !latest || question !== null || isBy(there ?? latest)
    || (saysToStop && isInvited && !isToAnother && earlier.some(run => isBy(run) && (run === latest || isUnstopped(run) || mayCallAgain(run, now))))
  if (!isTheirs && !mayStart) {
    if (await runs.byEvent(event.id) || await runs.hasFollowUp(event.id)) return
    const notYours = `Nobody is at work in this thread. The next session here gets what you wrote${isInvited ? '. To start it, write “@Claude …” here.' : ', but only the owner and members invited by the owner can start one.'}`
    // A silent one may still call, and then gets it. But they shouldn't wait for that.
    if (addressed && !(there && isListening(there, now))) await refuse(notYours)
    // Whoever asked here before, and may not know that somebody else has gone on with it. Once for each session.
    else if (!addressed && !there && isOpen && history.some(run => run.asker === event.sender))
      await say(desk, thread, `theirs-${history.at(-1)!.id}-${event.sender}`, notYours, [event.sender])
    return void await overhear(desk, latest, there, event, request, others, isInvited)
  }
  if (!addressed && latest) {
    if (isToAnother) return void await overhear(desk, latest, there, event, request, others, isInvited)
    // Then it's for a session that's there, or about its change or its question.
    if (!isOpen) {
      // It may be a “thanks”, so nobody is notified. But a wish mustn't be lost without a word.
      if (latest.stop_at === null) await mention(desk, latest, `left-${latest.heard_at ?? latest.created_at}-${event.sender}`, 'My session here has ended, so nobody reads this any more. If you want something else, write “@Claude …” here, which starts a new one.')
      return
    }
    // An answer to something else that we said isn't one to the question.
    if (question && answered?.sender === settings.claude && ![quote(question.text), ANSWER_IT].some(words => ownTextOf(answered.content).includes(words))) question = null
  }
  if (!isInvited)
    return addressed ? refuse('I take requests from the owner and current members invited by the owner.') : undefined

  // First of all, whatever becomes of it: it may be an objection to a change that would go in by itself.
  await runs.written(thread, event.id, event.sentAt)
  const known = await runs.byEvent(event.id)
  if (known) {
    const note = known.answered_at === null ? (await read(desk, event, thread, request.refersTo, others)).note : ''
    return void await answer(desk, known, note && `\n${note}`)
  }
  if (await runs.hasFollowUp(event.id)) return
  // By the clock of its homeserver, it's older than somebody else's request, whose session is at work.
  if (addressed && !there && history.some(run => !earlier.includes(run) && !isBy(run) && isListening(run, now)))
    return refuse('Somebody else has just started a session here. Please write that again, and it gets it.')
  if (saysToStop) {
    const stopping = await stop(desk, earlier.filter(isBy))
    if (stopping) return refuse(stopping, 'stopping')
    const asking = question ?? (isBy(latest) ? await runs.openQuestion(thread, event.sentAt) : null)
    if (asking) {
      await runs.askToStop({id: asking.run_id}, now)
      return refuse('Then I’ll leave it at that.', 'stopping')
    }
    if (!there || isBy(there)) return addressed ? refuse(earlier.every(isBy) ? 'Nothing is running in this thread.' : 'Nothing that you asked for is running in this thread. Only whoever asked for something and the owner can stop it.') : undefined
  }
  const running = question ? whoAsked(earlier, question.run_id, now) : there
  if (running && isBy(running) && await passOn(desk, running, event, request, others)) return
  // If it has ended just now, a new one starts.
  if (running && latest && !isBy(running) && await overhear(desk, latest, running, event, request, others, isInvited, !addressed || saysToStop)) return
  if (question && text === '')
    return void await say(desk, thread, `wordless-${question.run_id}-${event.sender}`, 'My session here has ended, and I can’t take a picture alone for an answer to its question. Write a few words with it, and a new one goes on with that.', [event.sender])
  if (!addressed && !question) {
    // As they are now: one may have left a moment ago, or an older one may have been the last at work.
    const lastHeard = (run: Run) => run.heard_at ?? run.created_at
    const last = (await runs.inThread(thread)).reduce((a, b) => (lastHeard(b) >= lastHeard(a) ? b : a))
    // Once after each session and for each person, not after every “thanks”. Who stopped it knows.
    if ((last.stop_at === null || !isBy(last)) && (running || earlier.some(run => isPending(run) || mayCallAgain(run, now)))) await say(desk, thread, `over-${lastHeard(last)}-${event.sender}`, 'Nobody has read that, because my session here has ended. To go on, write “@Claude …” here, which starts a new one.', [event.sender])
    return
  }

  // Before claiming, because a failure after that can't be tried again: a session may have started.
  const together = question ? await withOthers(desk, event, {...request, addressed: true}) : {request, others}
  const {texts, isClear, passed, brings, lookBecause, note, missing} = await read(desk, event, thread, together.request.refersTo, together.others)
  if (text === null || !isClear) return refuse(UNCLEAR)
  const numbers = await runs.addFiles(thread, event.id, passed)
  const claimed = await runs.claim({
    event_id: event.id, thread_id: thread, asker: event.sender, request: worded([{text: inLines(markSpoken(event, text), missing), brings}], numbers)[0] ?? '', asked_at: event.sentAt, look_because: owner ? lookBecause : OTHERS_WORDS,
  }, question, settings.dailyLimit, now)
  if (!claimed) {
    if (await runs.byEvent(event.id)) return // the same message, a moment ago
    const latest = question && await runs.latest(thread)
    // Or another answer, whose session gets this one too if it may.
    if (latest && latest.id !== question!.run_id) {
      if (isBy(latest) && await passOn(desk, latest, event, together.request, together.others)) return
      return refuse('Another answer came a moment before this one, and a new session works with that. It hasn’t read this one. If you want something else, ask for it with “@Claude …” in the room.')
    }
    if (latest?.stop_at) return // whoever said so has heard
    return refuse(`That’s all for today: I take ${settings.dailyLimit} requests a day from each person. Please ask again tomorrow.`)
  }
  await answer(desk, await start(desk, claimed, worded(texts, numbers)), note && `\n${note}`)
}

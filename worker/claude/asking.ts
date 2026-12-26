// From a message to a running session.
import {say, tellAsker, threadOf, type Desk} from './desk'
import type {MatrixEvent} from './matrix'
import {LINK, seenText, type Request} from './request'
import {OTHERS_WORDS, type Run, type Runs} from './runs'
import {createKey, isListening, isStop} from './talk'

const MINUTE = 60 * 1000

/** What the session gets. JSON without `<`, so that no message can pretend to be another part of it,
 *  or to end the block that Anthropic puts around it.
 *  The saved prompt explains the fields (worker/claude/task-prompt.md). */
const writeBrief = async (runs: Runs, run: Run, referred: string[], key: string): Promise<string> => {
  const earlier = (await runs.inThread(run.thread_id)).filter(({id}) => id !== run.id)
  return JSON.stringify({
    chat_key: key, // first, because the hook in the session takes the first one it finds
    request_id: run.id,
    request: run.request,
    refers_to: referred.filter(Boolean),
    earlier_requests_in_this_thread: earlier.map(({request, state, pull_number: pull}) => ({request, state, pull_request: pull})),
  }, null, 2).replaceAll('<', '\\u003c')
}

const start = async ({builder, runs}: Desk, run: Run, referred: string[]): Promise<Run> => {
  const {key, hash} = await createKey()
  run = await runs.update(run, {key_hash: hash}) // before the session is there to use it
  const outcome = await builder.start(await writeBrief(runs, run, referred, key))
  if (outcome.started === 'unknown') return runs.update(run, {state: 'working'})
  return runs.update(run, outcome.started ? {state: 'working', session_url: outcome.sessionUrl} : {state: 'failed', problem: outcome.problem})
}

const answerFor = ({state, problem, session_url: sessionUrl}: Run): string => {
  if (state === 'failed') return `I couldn’t start: ${problem}`
  if (!sessionUrl) return 'I tried to start, but got no clear answer, so I don’t know whether anyone is working on this. If no pull request shows up here in an hour, please ask again.'
  return `On it. You can watch here: ${sessionUrl}\nWrite in this thread to add or ask something, or “stop” to stop me. I’ll say so here when there’s something to look at.`
}

/** Gives the first answer, unless that has happened, and returns the run as it is then. Safe to repeat. */
export const answer = async (desk: Desk, run: Run, note = ''): Promise<Run> => {
  if (run.answered_at !== null) return run
  if (run.state === 'starting') {
    // Whoever claimed it is still at it, or was cut off after perhaps starting a session.
    if (desk.now - run.created_at < 5 * MINUTE) return run
    run = await desk.runs.update(run, {state: 'working'})
  }
  const text = answerFor(run) + note
  const id = await tellAsker(desk, run, 'answer', text)
  return desk.runs.update(run, {answered_at: desk.now, answer_id: id, answer: text})
}

/** What the asker answers or continues, as people see it. A text is null if that may differ between apps. */
const read = async ({matrix, runs, settings}: Desk, event: MatrixEvent, thread: string, ids: string[]) => {
  const messages = (await Promise.all(ids.map(id => matrix.event(id)))).filter(other => other !== null)
  const texts = messages.map(({type, content}) => (type === 'm.room.message' ? seenText(content) : '')).filter(text => text !== null)
  // Claude's own messages quote pull requests, so what came into the thread they're in counts as well.
  const quoted = await Promise.all(messages.filter(({sender}) => sender === settings.claude).map(message => runs.inThread(threadOf(message))))
  const answersOthers = messages.some(({sender}) => sender !== event.sender && sender !== settings.claude)
  return {
    texts, answersOthers, isClear: texts.length === messages.length,
    bringsOthersWords: answersOthers || [...await runs.inThread(thread), ...quoted.flat()].some(({asker, look_because: because}) => asker !== event.sender || because === OTHERS_WORDS),
    missing: [
      ...([event, ...messages].some(({content}) => content.msgtype === 'm.image') ? ['I can’t pass on pictures yet, so whoever builds this only sees your words.'] : []),
      ...(texts.some(text => text.includes(LINK)) || seenText(event.content)?.includes(LINK) ? ['I can’t read links and mentions, nor the words they’re under. If they matter, ask again with those words written out.'] : []),
    ],
  }
}

const UNCLEAR = 'Apps may show this message, or one it refers to, in different ways, so I can’t be sure that I read what you see. Please ask again as plain text, without formatting, and not as an answer to that message.'

/** Hands a message to the session at work in its thread. False if that has just ended. */
const passOn = async (desk: Desk, run: Run, event: MatrixEvent, {text, thread, addressed, refersTo}: Request): Promise<boolean> => {
  const {runs, now} = desk
  const answer = (occasion: string, words: string) => say(desk, thread, `${occasion}-${event.id}`, words, [event.sender])
  if (text !== null && isStop(text)) {
    await runs.askToStop(run, now)
    await answer('stopping', 'I’ll stop after what I’m doing right now.')
    return true
  }
  // The session got the thread's first message when it started.
  const {texts, isClear, answersOthers, bringsOthersWords, missing} = await read(desk, event, thread, refersTo.filter(id => id !== thread))
  if (answersOthers && !addressed) return true // people talking with each other
  if (text === null || !isClear) {
    await answer('refusal', UNCLEAR)
    return true
  }
  if (bringsOthersWords) await runs.update(run, {look_because: OTHERS_WORDS})
  if (text && !await runs.addFollowUp(run, {event_id: event.id, sender: event.sender, text, refers_to: JSON.stringify(texts.filter(Boolean))}, now)) return false
  if (missing.length) await answer('note', missing.join('\n'))
  return true
}

export const ask = async (desk: Desk, event: MatrixEvent, request: Request): Promise<void> => {
  const {settings, builder, runs, now} = desk
  const refuse = async (why: string): Promise<void> => void await say(desk, request.thread, `refusal-${event.id}`, why, [event.sender])
  const running = (await runs.inThread(request.thread)).findLast(run => isListening(run, now))
  const role = settings.people.get(event.sender)
  // Without @Claude, only what somebody writes who could also have asked for it, to a session that's there.
  if (!request.addressed && !(running && role && builder.worksFor(role))) return
  if (!role) return refuse('Sorry, I only take requests from people on my list. An admin can add you.')
  if (!builder.worksFor(role))
    return refuse('Thanks! For now I can only build what achat’s owner asks for. That will change. Until then, ask them to pass it on by replying to your message with @Claude.')

  const known = await runs.byEvent(event.id)
  if (known) return void await answer(desk, known)
  if (await runs.hasFollowUp(event.id)) return
  if (running && await passOn(desk, running, event, request)) return
  if (!request.addressed) return refuse('My session here has just ended. To go on, write “@Claude …”, which starts a new one.')
  if (request.text !== null && isStop(request.text)) return refuse('Nothing is running in this thread.')

  // Before claiming, because a failure after that can't be tried again: a session may have started.
  const {texts, isClear, bringsOthersWords, missing} = await read(desk, event, request.thread, request.refersTo)
  if (request.text === null || !isClear) return refuse(UNCLEAR)
  const claimed = await runs.claim({event_id: event.id, thread_id: request.thread, asker: event.sender, request: request.text, look_because: bringsOthersWords ? OTHERS_WORDS : null}, settings.dailyLimit, now)
  if (!claimed) {
    if (await runs.byEvent(event.id)) return // the same message, a moment ago
    return refuse(`That’s all for today: I take ${settings.dailyLimit} requests a day from each person. Please ask again tomorrow.`)
  }
  await answer(desk, await start(desk, claimed, texts), missing.map(text => `\n${text}`).join(''))
}

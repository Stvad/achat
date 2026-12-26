// From a message to a running session.
import {say, tellAsker, threadOf, type Desk} from './desk'
import type {MatrixEvent} from './matrix'
import {LINK, seenText, type Request} from './request'
import {OTHERS_WORDS, type Run, type Runs} from './runs'

const MINUTE = 60 * 1000

/** What the session gets. JSON without `<`, so that no message can pretend to be another part of it,
 *  or to end the block that Anthropic puts around it.
 *  The saved prompt explains the fields (worker/claude/task-prompt.md). */
const writeBrief = async (runs: Runs, run: Run, referred: string[]): Promise<string> => {
  const earlier = (await runs.inThread(run.thread_id)).filter(({id}) => id !== run.id)
  return JSON.stringify({
    request_id: run.id,
    request: run.request,
    refers_to: referred.filter(Boolean),
    earlier_requests_in_this_thread: earlier.map(({request, state, pull_number: pull}) => ({request, state, pull_request: pull})),
  }, null, 2).replaceAll('<', '\\u003c')
}

const start = async ({builder, runs}: Desk, run: Run, referred: string[]): Promise<Run> => {
  const outcome = await builder.start(await writeBrief(runs, run, referred))
  if (outcome.started === 'unknown') return runs.update(run, {state: 'working'})
  return runs.update(run, outcome.started ? {state: 'working', session_url: outcome.sessionUrl} : {state: 'failed', problem: outcome.problem})
}

const answerFor = ({state, problem, session_url: sessionUrl}: Run): string => {
  if (state === 'failed') return `I couldn’t start: ${problem}`
  if (!sessionUrl) return 'I tried to start, but got no clear answer, so I don’t know whether anyone is working on this. If no pull request shows up here in an hour, please ask again.'
  return `On it. You can watch here: ${sessionUrl}\nI’ll say so here when there’s something to look at.`
}

/** Gives the first answer, unless that has happened, and returns the run as it is then. Safe to repeat. */
export const answer = async (desk: Desk, run: Run, note = ''): Promise<Run> => {
  if (run.answered_at !== null) return run
  if (run.state === 'starting') {
    // Whoever claimed it is still at it, or was cut off after perhaps starting a session.
    if (desk.now - run.created_at < 5 * MINUTE) return run
    run = await desk.runs.update(run, {state: 'working'})
  }
  await tellAsker(desk, run, 'answer', answerFor(run) + note)
  return desk.runs.update(run, {answered_at: desk.now})
}

export const ask = async (desk: Desk, event: MatrixEvent, request: Request): Promise<void> => {
  const {settings, matrix, builder, runs, now} = desk
  const refuse = async (why: string): Promise<void> => void await say(desk, request.thread, `refusal-${event.id}`, why, [event.sender])
  const role = settings.people.get(event.sender)
  if (!role) return refuse('Sorry, I only take requests from people on my list. An admin can add you.')
  if (!builder.worksFor(role))
    return refuse('Thanks! For now I can only build what achat’s owner asks for. That will change. Until then, ask them to pass it on by replying to your message with @Claude.')

  const known = await runs.byEvent(event.id)
  if (known) return void await answer(desk, known)
  // Before claiming, because a failure after that can't be tried again: a session may have started.
  const referred = (await Promise.all(request.refersTo.map(id => matrix.event(id)))).filter(other => other !== null)
  const texts = referred.map(({type, content}) => (type === 'm.room.message' ? seenText(content) : '')).filter(text => text !== null)
  if (request.text === null || texts.length < referred.length)
    return refuse('Apps may show this message, or one it refers to, in different ways, so I can’t be sure that I read what you see. Please ask again as plain text, without formatting, and not as an answer to that message.')
  const earlier = await runs.inThread(request.thread)
  // Claude's own messages quote pull requests, so what came into the thread they're in counts as well.
  const quoted = await Promise.all(referred.filter(({sender}) => sender === settings.claude).map(message => runs.inThread(threadOf(message))))
  const quotesOthers = referred.some(({sender}) => sender !== event.sender && sender !== settings.claude)
    || [...earlier, ...quoted.flat()].some(({asker, look_because: because}) => asker !== event.sender || because === OTHERS_WORDS)
  const claimed = await runs.claim({event_id: event.id, thread_id: request.thread, asker: event.sender, request: request.text, look_because: quotesOthers ? OTHERS_WORDS : null}, settings.dailyLimit, now)
  if (!claimed) {
    if (await runs.byEvent(event.id)) return // the same message, a moment ago
    return refuse(`That’s all for today: I take ${settings.dailyLimit} requests a day from each person. Please ask again tomorrow.`)
  }
  const missing = [
    ...([event, ...referred].some(({content}) => content.msgtype === 'm.image') ? ['I can’t pass on pictures yet, so whoever builds this only sees your words.'] : []),
    ...([request.text, ...texts].some(text => text.includes(LINK)) ? ['I can’t read links and mentions, nor the words they’re under. If they matter, ask again with those words written out.'] : []),
  ]
  await answer(desk, await start(desk, claimed, texts), missing.map(text => `\n${text}`).join(''))
}

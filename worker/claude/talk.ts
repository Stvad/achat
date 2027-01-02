// A running session and its thread. Nothing can call a session, so the session calls us, between
// any two things it does (scripts/cloud-hook.mjs): it says what it's doing, and gets what was
// written in the thread meanwhile. It works for any builder whose sessions can make a web request.
import {CODE_TYPE, fileNameFor, IN_FILE, isHash, MOST_IN_FILE} from '../../shared/codeFile'
import {extensionsIn, readClaims} from '../../shared/extension'
import {MOST_IN_CAPTION, MOST_IN_PICTURE, MOST_PICTURES} from '../../shared/extensionPicture'
import {hex, sha256} from './hash'
import {fields, type Fields} from './matrix'
import {codeIn} from './pictures'
import {mention, say, tellAsker, type Desk} from './desk'
import {messageAbout} from './early'
import {withoutInvisible, type Passed} from './request'
import {showSoFar} from './screenshots'
import {BY_A_FRIEND, type Run} from './runs'
import {endsInQuestion, inWords, quote, withinMessage} from './words'

const MINUTE = 60 * 1000
/** Longer than any one thing that a session does without calling. */
const SILENCE = 20 * MINUTE
const KEY_LASTS = 3 * 24 * 60 * MINUTE
const MAX_STEP = 200

/** With the key, a session can write in its request's thread, put an extension there as a file, with pictures of it, and read what's written there for it. Nothing else.
 *  The database has only its hash. */
export const createKey = async () => {
  const key = hex(crypto.getRandomValues(new Uint8Array(32)))
  return {key, hash: await sha256(key)}
}

/** Said when a session ends that has asked something. */
export const ANSWER_IT = 'If you answer its question here, a new one goes on with that.'

const isThere = (run: Run) => run.state !== 'failed' && run.ended_at === null && run.stop_at === null
const startedAt = (run: Run) => run.restarted_at ?? run.created_at
const isRecent = (run: Run, now: number, silence = SILENCE) => now - Math.max(startedAt(run), run.heard_at ?? 0) < silence
/** Whether what's written in the thread now would reach its session. */
export const isListening = (run: Run, now: number): boolean => isThere(run) && isRecent(run, now)
/** The session is silent, but may call again. If it doesn't, `reportLost` says so. */
export const mayCallAgain = (run: Run, now: number): boolean => isThere(run) && isRecent(run, now, 3 * 60 * MINUTE)

/** More is no stop, and looking for one would take long. */
const LONGEST_STOP = 1000
/** Only one, which is Claude: a “stop” that is also for somebody else may mean something else. */
const ADDRESSING = /\[[^\]]*\]\(\S*\)|@?claude(?:(?!\W*stop\b)\S)*/i

export const isStop = (text: string, addressed: boolean): boolean => text.length < LONGEST_STOP &&
  (addressed ? text.replace(ADDRESSING, '') : text).replace(/[\s:,.!`]+/g, '').toLowerCase() === 'stop'

/** Its change could still go in, perhaps with a pull request that we haven't heard of yet. */
export const isPending = (run: Run): boolean => run.state === 'working'
/** The same, and nobody has stopped it: a “stop” does something also when its session is gone. */
export const isUnstopped = (run: Run): boolean => isPending(run) && run.stop_at === null

/** Stops what `earlier` requests are still about to do, and so again when it's repeated. Returns what to
 *  say about it, or null if there's nothing to stop. */
export const stop = async ({runs, now}: Desk, earlier: Run[]): Promise<string | null> => {
  const going = earlier.filter(run => run.state !== 'failed' && run.ended_at === null && now - startedAt(run) < KEY_LASTS)
  const stopped = new Set([...going, ...earlier.filter(isUnstopped)])
  if (!stopped.size) return null
  for (const run of stopped) await runs.askToStop(run, now)
  return [
    !going.length ? 'The session has ended already.'
      : going.some(run => isRecent(run, now)) ? 'I’ll stop after what I’m doing right now.'
      : 'I’ll stop. I haven’t heard from the session for a while, so if it’s still there, that’s when it next calls.',
    [...stopped].every(run => run.is_draft === 1) ? 'Its pull request is a draft, so nothing more happens with it.' : 'If there’s a pull request, it waits for the owner’s approval. If you don’t want it, just leave it.',
  ].join(' ')
}

export interface Reply {
  /** `from`: only if it's from us and not from a person. `pictures` and `extensions`, if there are any: what `picture` and `extension` below take. */
  follow_ups: {id: number; text: string; refers_to: string[]; from?: 'achat'; pictures?: number[]; extensions?: number[]}[]
  stop: boolean
  /** How many pictures were posted, if the session wanted that. */
  shown?: number
  /** Its last words weren't posted, because the thread has all of that already. The hook tells it, and how to say what's new in them. */
  withheld?: true
}

const line = (value: unknown, max: number) => {
  const text = typeof value === 'string' ? withoutInvisible(value).replace(/\s+/g, ' ').trim() : ''
  return text.length > max ? `${text.slice(0, max)}…` : text
}

/** What we know ourselves about the code of an extension in a session's words. People turn it on without anyone else having
 *  looked, so this has to be there whatever the session says. */
const behindIt = async ({settings, runs}: Desk, {id, asker, look_because: because}: Run): Promise<string> => [
  `${asker} asked for this.`,
  asker !== settings.owner ? 'It follows their words, and maybe words of others that came with them.' : because && `${because[0].toUpperCase()}${because.slice(1)}.`,
  await runs.wereReviewed([id]) && 'The session that wrote it also read an automatic review, which can contain someone else’s words.',
  'Nobody has checked the code, so read it before you turn it on.',
].filter(Boolean).join(' ')

/** Nobody would hear that a session needs an answer. But in a turn that nobody started it often says again that it waits for one. */
const asksNow = async ({runs, now}: Desk, run: Run, words: string, asked: unknown) => endsInQuestion(words) && (asked !== false || await runs.openQuestion(run.thread_id, now) === null)

/** Whether the thread has the message about the session's pull request, or will get it, and nobody who has written to the session waits for its words. That
 *  message goes on saying how it is, so what the session says about its change is there already. Not with a draft: with one, a turn ends
 *  only if it can't go on by itself. */
const isInMessage = async (desk: Desk, run: Run, seen: number): Promise<boolean> => {
  const proposal = run.pull_number === null || run.is_draft === 1 ? null : await desk.proposals.byNumber(run.pull_number)
  const id = proposal && messageAbout(proposal)
  const message = id && await desk.matrix.event(id)
  const isComing = async () => proposal && (proposal.announced_at ?? (await desk.runs.isRepairing(run, seen) ? 0 : null))
  const since = message ? message.original.body ? message.sentAt : null : await isComing()
  return since !== null && !await desk.runs.hasWritten(run, seen, since)
}

/** Posts a session's words. Being quoted is all that marks them as not our own findings: it can say that its
 *  checks passed, too. `midway`: an answer to somebody while it goes on, or news. It ends nothing, asks nothing, and says nothing
 *  about the pull request. All other words end a turn. GitHub's notices start some, too, and nobody waits for the end of
 *  those. `asked`: false if the hook knows of nobody who started it. Then it depends on what we know. `goes_on`: something that
 *  it started still runs, and wakes it. Returns whether they were withheld, by `isInMessage`. */
const postWords = async (desk: Desk, run: Run, said: unknown, seen: number): Promise<boolean> => {
  const {id, text, midway, asked, goes_on: goesOn, extension: given, pictures: shown} = typeof said === 'object' && said !== null ? said as Record<string, unknown> : {}
  if (typeof text !== 'string' || typeof id !== 'string' || !/^[\w-]{1,64}$/.test(id)) return false
  const bare = withinMessage(withoutInvisible(text).trim())
  const isMidway = midway === true
  const brought = isMidway ? null : await broughtIn(desk, run, id, given)
  const isLost = !isMidway && given !== undefined && brought === null
  /** Before the words, or a question at their end wouldn't be known as one. */
  const words = bare && isLost ? `(An extension belongs here, but it didn’t get through. Ask for it again.)\n\n${bare}` : bare
  const pictures = brought || (!isMidway && extensionsIn(quote(words)).length === 1) ? await picturesOf(desk, run, id, shown) : []
  // Our answer got lost, or something failed after they were kept. By now they'd count as said before themselves.
  const kept = await desk.runs.keptAs(run, id)
  // No other message has a question of its, nor the code of an extension.
  const isNew = !isMidway && (await asksNow(desk, run, words, asked) || brought !== null || isLost || extensionsIn(quote(words)).length > 0)
  if (!words || (!kept && !isMidway && asked === false && !isNew && !await desk.runs.hasHeard(run, seen))) return false
  const isWithheld = !isMidway && (kept ? kept === 'withheld' : !isNew && await isInMessage(desk, run, seen))
  if (!isWithheld) await post(desk, run, id, words, isMidway, seen, brought, pictures)
  const saidAt = await desk.runs.keepWords(run, id, brought ? `${codeIn([brought.number])}\n${words}` : words, {inPassing: isMidway, withheld: isWithheld, goesOn: goesOn === true}, desk.now)
  if (isMidway) return false // or it would count as done with what a review found
  await desk.proposals.lookAfterReview(run.id, desk.now)
  await desk.runs.update(run, {said_at: saidAt}) // last, because after that it's not done again
  return isWithheld
}

interface Brought extends Passed {
  number: number
  hash: string
  name: string
  size: number
}
/** The extension that these words bring: `id` is the number that `handIn` gave it, so they can't name any other file. What else a session says of it only has to be
 *  possible, because achat shows its code only if that's so. `start` is the comment that it begins with. */
const broughtIn = async (desk: Desk, run: Run, saidId: string, given: unknown): Promise<Brought | null> => {
  const {id, size, start} = fields(given)
  const name = typeof start === 'string' ? readClaims(start).name : null
  if (!Number.isSafeInteger(id) || !Number.isSafeInteger(size) || (size as number) < 1 || (size as number) > MOST_IN_FILE || name === null) return null
  const file = await desk.runs.bring(run, saidId, id as number, false)
  return file?.hash ? {number: id as number, url: file.url, hash: file.hash, size: size as number, name} : null
}
/** The pictures of it, in the same way. They always fit: `inWords` leaves enough room for so few short captions. */
const picturesOf = async (desk: Desk, run: Run, saidId: string, given: unknown): Promise<Fields[]> => {
  const isSide = (value: unknown) => Number.isSafeInteger(value) && (value as number) > 0
  const pictures: Fields[] = []
  for (const each of Array.isArray(given) ? given.slice(0, MOST_PICTURES) : []) {
    const {id, hash, size, w, h, caption} = fields(each)
    if (!Number.isSafeInteger(id) || !isHash(hash) || !isSide(size) || (size as number) > MOST_IN_PICTURE || !isSide(w) || !isSide(h)) continue
    const file = await desk.runs.bring(run, saidId, id as number, true)
    const words = line(caption, MOST_IN_CAPTION - 1)
    if (file) pictures.push({url: file.url, hash, size, w, h, mimetype: 'image/png', ...(words && {caption: words})})
  }
  return pictures
}
/** A file with the words beside it. */
const asFile = ({url, hash, size, name}: Brought): Fields => ({
  msgtype: 'm.file', filename: fileNameFor(name), url, info: {mimetype: CODE_TYPE, size}, [IN_FILE]: {hash, name},
})

const post = async (desk: Desk, run: Run, id: string, words: string, isMidway: boolean, seen: number, brought: Brought | null, pictures: Fields[]): Promise<void> => {
  const more = brought ? asFile(brought) : {}
  const quoted = quote(words)
  // Without formatting there's no bar beside it, only a sign where each line begins, and one line can fill the screen.
  const all = brought || extensionsIn(quoted).length ? `${quoted}\n${await behindIt(desk, run)}` : quoted
  const body = 'formatted_body' in inWords(all) ? all : `The session says:\n${all}`
  const writers = await desk.runs.writers(run, seen)
  if (isMidway && writers.length) await say(desk, run.thread_id, `${run.id}-said-${id}`, body, writers)
  else await tellAsker(desk, run, `said-${id}`, body, writers, pictures.length ? {...more, [IN_FILE]: {...fields(more[IN_FILE]), pictures}} : more)
}

/** The numbers of the pictures and extensions that a message brought, as a session gets them: nothing at all if there are none. */
export const filesBy = (all: {id: number; event_id: string; hash: string | null}[]) => (event: string): {pictures?: number[]; extensions?: number[]} => {
  const [pictures, extensions] = [true, false].map(isPicture => all.filter(({event_id: by, hash}) => by === event && (hash === null) === isPicture).map(({id}) => id))
  return {...(pictures.length && {pictures}), ...(extensions.length && {extensions})}
}

const runOf = async ({runs, now}: Desk, key: unknown): Promise<Run | null> => {
  const run = typeof key === 'string' ? await runs.byKey(await sha256(key)) : null
  return run && now - startedAt(run) <= KEY_LASTS ? run : null
}

/** A picture that was sent in the session's thread for it. Null if its key is wrong or too old, or there's no such picture. */
export const picture = async (desk: Desk, {key, picture: id}: Record<string, unknown>): Promise<ReadableStream | null> => {
  const found = await fileOf(desk, key, id)
  return found?.hash === null ? desk.matrix.download(found.url) : null
}
const fileOf = async (desk: Desk, key: unknown, id: unknown): Promise<Passed | null> => {
  const run = Number.isSafeInteger(id) ? await runOf(desk, key) : null
  return run && desk.runs.file(run, id as number)
}
/** The same for an extension that came as a file, with the hash that its code has to have. That's for the session to check: hashing takes computing time. */
export const extension = async (desk: Desk, {key, extension: id}: Record<string, unknown>): Promise<{file: ReadableStream; hash: string} | null> => {
  const found = await fileOf(desk, key, id)
  const file = found?.hash ? await desk.matrix.download(found.url, MOST_IN_FILE) : null
  return file && {file, hash: found!.hash!}
}

/** Of one session. Each can be large, and the homeserver keeps it. */
const [MOST_HANDED_IN, MOST_PICTURES_HANDED_IN] = [20, 20 * MOST_PICTURES]
/** An extension that a session hands in, for its last words. It goes on to the homeserver as it arrives, and nothing of it stays here. Gives the number by which
 *  they bring it. Null if the key is wrong or too old, or the session was told to stop, also meanwhile.
 *  Without a `hash` it's a picture of one. Like those that people send, the next session in the thread can have it, too. */
export const handIn = async (desk: Desk, key: string, file: ReadableStream<Uint8Array>, size: number, hash: string | null): Promise<{id: number} | 'enough' | null> => {
  const run = await runOf(desk, key)
  if (!run || run.stop_at !== null) return null
  if (await desk.runs.handedIn(run, hash === null) >= (hash === null ? MOST_PICTURES_HANDED_IN : MOST_HANDED_IN)) return 'enough'
  await desk.runs.heard(run, desk.now) // it can't say anything else meanwhile
  const url = await desk.matrix.upload(file, 'application/octet-stream', size)
  const now = await runOf(desk, key) // that can take minutes
  return now && now.stop_at === null ? {id: await desk.runs.addHandedIn(run, {url, hash})} : null
}

/** Whether somebody would go on waiting for a session that leaves: it hasn't said its last words on what it had to do. What came of a change that's
 *  merged or closed is known, so then only on what a person has written. */
const leavesSomethingOpen = async ({runs}: Desk, run: Run, seen: number): Promise<boolean> =>
  (run.state === 'merged' || run.state === 'closed' ? runs.hasWritten(run, seen, 0) : await runs.hasHeard(run, seen) || runs.wentOn(run))

/** A session called. `report` can be anything. Null if its key is wrong or too old. */
export const hear = async (desk: Desk, report: Record<string, unknown>): Promise<Reply | null> => {
  const run = await runOf(desk, report.key)
  if (!run) return null
  const seen = Number.isSafeInteger(report.seen) ? report.seen as number : 0
  const isWithheld = await postWords(desk, run, report.said, seen)
  return {...await reply(desk, run, report, seen), ...(isWithheld && {withheld: true})}
}

/** `asked` comes only with last words that are said as what it's doing, because something in the background still runs. */
const reply = async (desk: Desk, run: Run, {doing, asked, state, show}: Record<string, unknown>, seen: number): Promise<Reply> => {
  const {runs, matrix, now} = desk
  const canAct = state === 'listening' || state === 'leaving' // or it's a part of the session, or a command in it
  if (run.stop_at !== null) {
    await runs.heard(run, now)
    // Each time, because an answer can get lost.
    if (canAct && run.ended_at === null && await runs.end(run, now)) await mention(desk, run, 'stopped', 'Stopped. To go on, write “@Claude …” here, which starts a new session.')
    return {follow_ups: [], stop: canAct}
  }
  const isQuestion = typeof doing === 'string' && endsInQuestion(doing)
  // Of long words, a question stands at the end, where they'd be cut off.
  const step = asked === false && !await runs.hasHeard(run, seen) ? '' : line(isQuestion && doing.length > MAX_STEP ? doing.trim().split(/\n\s*\n/).at(-1) : doing, MAX_STEP)
  await runs.heard(run, now)
  // As with last words. That's never worth failing for, or losing what somebody wrote.
  const isWithheld = !!step && !isQuestion && await isInMessage(desk, run, seen).catch(() => false)
  if (step && !isWithheld) await mention(desk, run, `step-${await runs.addStep(run, step)}`, quote(step))
  const nothing: Reply = {follow_ups: [], stop: false, ...(isWithheld && asked !== undefined && {withheld: true})}
  if (show === true) return {...nothing, shown: await showSoFar(desk, run, seen)}
  if (!canAct) return nothing

  const isLeaving = state === 'leaving' && run.ended_at === null
  const isOpen = isLeaving && await leavesSomethingOpen(desk, run, seen) // before it's noted that it has all of it
  for (const {event_id: event, from_achat: fromAchat} of await runs.taken(run, seen, now)) if (!fromAchat) await matrix.react(`claude-seen-${event}`, event, '👀').catch(() => {})
  if (state === 'leaving' && await runs.end(run, now)) {
    await desk.proposals.lookAfterReview(run.id, now)
    const last = await runs.openQuestion(run.thread_id, now)
    const question = last?.run_id === run.id ? last.text : null
    // GitHub's notices can wake it many times. That's said once, and again only if there's something new in it: the homeserver
    // takes the same one no second time.
    if (question !== null || isOpen) await mention(desk, run, `ended-${run.written_at ?? 0}-${question === null ? '' : await sha256(question)}`, `This session has ended. ${question !== null
      ? `${ANSWER_IT} That works for three days. For anything else, write “@Claude …”.` : 'To go on, write “@Claude …” here, which starts a new one.'}`)
    return nothing
  }
  const waiting = await runs.waiting(run)
  const filesOf = waiting.length ? filesBy(await runs.files(run.thread_id)) : null
  return {...nothing, follow_ups: waiting.map(({id, event_id: event, text, refers_to: others, from_achat: fromAchat}) => ({id, text, refers_to: JSON.parse(others) as string[], ...(fromAchat && {from: 'achat' as const}), ...filesOf?.(event)}))}
}

/** Says so when a session went away without what was written for it. */
export const reportLost = async (desk: Desk): Promise<void> => {
  for (const {id, thread_id: thread, event_id: event, sender, text, from_achat: fromAchat, is_aside: isAside} of await desk.runs.lost(desk.now - SILENCE)) {
    // Another session gets that, the next time we look.
    if (fromAchat) await desk.proposals.repairLost(Number(event.slice('repair-'.length)))
    // Who only talked along expects nothing. The next session there gets it. But whoever could have started one may wait for this one.
    else if (!isAside || (text.startsWith(BY_A_FRIEND) && /claude/i.test(text))) await say(desk, thread, `lost-${event}`, `“${line(isAside ? text.slice(BY_A_FRIEND.length) : text, 60)}” didn’t reach the session, which has gone silent. To have it done, ask again here with @Claude, which starts a new one.`, [sender])
    await desk.runs.giveUp(id, desk.now)
  }
}

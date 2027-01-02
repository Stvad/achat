// The requests and what became of them. The tables are in worker/migrations/000*_claude*.sql.
import type {Database} from '../database'
import type {Passed} from './request'
import {endsInQuestion} from './words'

const DAY = 24 * 60 * 60 * 1000

export interface Run {
  id: string
  event_id: string
  thread_id: string
  asker: string
  request: string
  /** The last words of the session before, which end in a question, if this was written as an answer to them. */
  question: string | null
  state: 'starting' | 'working' | 'failed' | 'merged' | 'closed'
  problem: string | null
  session_url: string | null
  /** The latest that came of it. Its `state` says what became of that one. Both are read from the pull request's own row. */
  readonly pull_number: number | null
  /** 1 if that one is a draft, so that its session isn't done with it. */
  readonly is_draft: number | null
  created_at: number
  answered_at: number | null
  overdue_at: number | null
  /** Why it waits for the owner whatever it changes. Finishes the sentence "because …". Each such reason
   *  spreads to other requests. */
  look_because: string | null
  key_hash: string | null
  asked_at: number | null
  active_at: number | null
  said_at: number | null
  written_at: number | null
  heard_at: number | null
  stop_at: number | null
  ended_at: number | null
  /** When a later session took it over. */
  restarted_at: number | null
}
/** Something written in the thread for the session that is at work there. */
interface FollowUp {
  id: number
  event_id: string
  sender: string
  text: string
  /** JSON, a list of texts. */
  refers_to: string
  written_at: number
  /** 1 if nobody wrote it but we did. It counts for nothing about who has to approve. */
  from_achat: number
  /** 1 if it's by somebody else than who asked or the owner, or was said to another person. Then it closes no question and starts nothing. */
  is_aside: number
}
type NewFollowUp = Omit<FollowUp, 'id' | 'is_aside'> & {is_aside?: number}
/** A picture of a request's change, as it was posted last. */
export interface Shown {
  name: string
  /** Git's name for what's in it. After a ? as long as we don't know that it has arrived. */
  blob: string
  /** How many of that name were posted. */
  nth: number
}
// The first 12 digits of a UUID are random.
const newId = () => crypto.randomUUID().replace('-', '').slice(0, 12)

/** The reasons to wait that spread: a session that got words the asker didn't write, or may not have seen, can
 *  reach every branch. */
export const OTHERS_WORDS = 'the request brings in somebody else’s words'
export const A_LINK = 'the request has a link or a mention in it, which can say more than apps show'
export const A_PICTURE = 'a picture came with the request, and somebody else’s words may be in it'
/** This one doesn't spread. */
export const NOT_ALL = 'something came with it that its session couldn’t get'
/** The later ones tell more about what can have come into a session, and what follows from the others follows from them as well. */
const BY_WEIGHT = [NOT_ALL, A_PICTURE, A_LINK, OTHERS_WORDS]

/** Before words that aren't by whoever asked or the owner. The session's instructions explain them. */
export const BY_ANOTHER = '(by somebody else) '
export const BY_A_FRIEND = '(by somebody else who may steer) '

const withoutMark = (text: string) => text.slice([BY_A_FRIEND, BY_ANOTHER].find(mark => text.startsWith(mark))?.length ?? 0)

/** What `in_passing` is for a session's words that weren't posted. */
const WITHHELD = 2
/** Before them, for the next session: its people don't know what they say. */
const UNREAD = '(not posted, so nobody here has read it) '

/** Of a message that somebody answers among the people there. It's among what was said, too, and may not crowd out the rest. */
const MAX_QUOTED = 500

/** SQL: whether a session of the request `c` may have read what an automatic review found, also if we don't know that it did. */
const REVIEWED = "EXISTS (SELECT 1 FROM claude_repairs r JOIN claude_proposals p ON p.number = r.number WHERE p.run_id = c.id AND r.key LIKE 'review %' AND r.problem IS NULL)"

/** SQL: stands in `claude_pictures` for the message with a session's words. No id of the homeserver's has a space. */
const SAID_IN = (run: string, saidId: string) => `('said ' || ${run} || ' ' || ${saidId})`
/** SQL: the same for what no words have brought yet. */
const HANDED_IN = (run: string) => `('handed in ' || ${run})`
/** SQL: the latest request in a thread that didn't fail to start. */
const latestIn = (thread: string) => `(SELECT id FROM claude_runs WHERE thread_id = ${thread} AND state != 'failed' ORDER BY created_at DESC, rowid DESC LIMIT 1)`

export const connectRuns = (db: Database) => {
  type Value = string | number | null
  const first = <Row = Run>(sql: string, ...values: Value[]) => db.prepare(sql).bind(...values).first<Row>()
  const all = async <Row = Run>(sql: string, ...values: Value[]) => (await db.prepare(sql).bind(...values).all<Row>()).results
  const run = (sql: string, ...values: Value[]) => db.prepare(sql).bind(...values).run()
  /** Of the files that a message brought, by their addresses. */
  const numbersOf = async (eventId: string): Promise<ReadonlyMap<string, number>> =>
    new Map((await all<{id: number; url: string}>('SELECT id, url FROM claude_pictures WHERE event_id = ?', eventId)).map(({id, url}) => [url, id]))

  return {
    byEvent: (eventId: string) => first('SELECT * FROM claude_requests WHERE event_id = ?', eventId),
    byId: (id: string) => first('SELECT * FROM claude_requests WHERE id = ?', id),
    byKey: (hash: string) => first('SELECT * FROM claude_requests WHERE key_hash = ?', hash),
    inThread: (thread: string) => all('SELECT * FROM claude_requests WHERE thread_id = ? ORDER BY created_at', thread),
    /** The thread of the request that a message made, or added something to, though it was written elsewhere. */
    threadBy: async (eventId: string) => (await first<{thread_id: string}>(
      'SELECT thread_id FROM claude_runs WHERE event_id = ?1 OR id = (SELECT run_id FROM claude_follow_ups WHERE event_id = ?1 AND NOT is_aside)', eventId))?.thread_id ?? null,
    /** Those that there are among these. */
    among: (ids: string[]) => all('SELECT * FROM claude_requests WHERE id IN (SELECT value FROM json_each(?))', JSON.stringify(ids)),
    /** Those that may still need something: an answer, or a pull request. If its session said its last words, and nothing has reached it since,
     *  they're what came of it. Decided here, because one query for each of those would use up the 50 that Cloudflare allows a call. */
    open: (now: number) => all(`
      SELECT * FROM claude_requests c WHERE answered_at IS NULL OR (state = 'working' AND pull_number IS NULL AND created_at > ? AND (said_at IS NULL
        OR EXISTS (SELECT 1 FROM claude_said s WHERE s.run_id = c.id AND s.said_at = c.said_at AND s.goes_on)
        OR EXISTS (SELECT 1 FROM claude_follow_ups f WHERE f.run_id = c.id AND f.settled_at > c.said_at AND NOT f.was_lost)))
    `, now - 7 * DAY),

    /** Whether another request with somebody else's words, a link or a picture is being worked on, or something happened with it today:
     *  its session can write to every branch as long as it's there. */
    othersWordsAbout: async (id: string | null, now: number, withReviews: boolean) => await first(
      "SELECT 1 AS found FROM claude_requests c WHERE (look_because != '" + NOT_ALL + "' OR (? AND " + REVIEWED + ")) AND id IS NOT ? AND (state IN ('starting', 'working') OR max(created_at, coalesce(active_at, 0)) > ?)", withReviews ? 1 : 0, id, now - DAY) !== null,
    /** Whether a session of one of these may have read what an automatic review found. */
    wereReviewed: async (ids: string[]) => await first(`SELECT 1 AS found FROM claude_requests c WHERE id IN (SELECT value FROM json_each(?)) AND ${REVIEWED}`, JSON.stringify(ids)) !== null,

    /** Null if that message already has a run, or its author has no requests left today. One statement,
     *  so two pushes for one message can't both get a run, nor two messages the last place. If it
     *  answers a question, it's also null once the run that asked is no longer the thread's latest, or was told to
     *  stop: of several answers, one starts a session. */
    claim: ({event_id: event, thread_id: thread, asker, request, asked_at: askedAt, look_because: because}: Pick<Run, 'event_id' | 'thread_id' | 'asker' | 'request' | 'asked_at' | 'look_because'>, answered: {run_id: string; text: string} | null, dailyLimit: number, now: number) => first(`
      INSERT INTO claude_runs (id, event_id, thread_id, asker, request, state, created_at, look_because, asked_at, question)
      SELECT ?1, ?2, ?3, ?4, ?5, 'starting', ?6, ?9, ?10, ?12
      WHERE (SELECT COUNT(*) FROM claude_runs WHERE asker = ?4 AND created_at > ?7 AND state != 'failed') < ?8
      AND (?11 IS NULL OR EXISTS (SELECT 1 FROM claude_runs WHERE id = ?11 AND stop_at IS NULL AND id = ${latestIn('?3')}))
      ON CONFLICT (event_id) DO NOTHING RETURNING *
    `, newId(), event, thread, asker, request, now, now - DAY, dailyLimit, because, askedAt, answered?.run_id ?? null, answered?.text ?? null),

    update: async (old: Run, given: Partial<Omit<Run, 'id' | 'pull_number' | 'is_draft'>>): Promise<Run> => {
      const change = {...given, active_at: Date.now()}
      const names = Object.keys(change) as (keyof typeof change)[]
      await run(`UPDATE claude_runs SET ${names.map(name => `${name} = ?`).join(', ')} WHERE id = ?`, ...names.map(name => change[name]!), old.id)
      return {...old, ...change}
    },

    /** Has its change wait for the owner. One statement that only ever puts a weightier reason in place of another, because
     *  several messages come at once. */
    waitBecause: ({id}: Run, reason: string) => run(`
      UPDATE claude_runs SET active_at = ?1, look_because = CASE WHEN look_because IS NULL OR look_because IN (SELECT value FROM json_each(?2)) THEN ?3 ELSE look_because END WHERE id = ?4
    `, Date.now(), JSON.stringify(BY_WEIGHT.slice(0, BY_WEIGHT.indexOf(reason))), reason, id),

    /** Lets the session with this key go on with a request. Null if somebody stopped it, or another has taken it over. */
    takeOver: async (old: Run, hash: string, now: number): Promise<Run | null> => await first<{id: string}>(
      'UPDATE claude_runs SET key_hash = ?1, restarted_at = ?2, active_at = ?2, ended_at = NULL WHERE id = ?3 AND stop_at IS NULL AND key_hash IS ?4 RETURNING id', hash, now, old.id, old.key_hash)
      && {...old, key_hash: hash, restarted_at: now, ended_at: null},
    /** Whether what the session heard last came from us and not from a person. It has all up to `seen`. */
    isRepairing: async ({id, restarted_at: restartedAt}: Run, seen: number): Promise<boolean> => {
      const last = await first<FollowUp>('SELECT * FROM claude_follow_ups WHERE run_id = ? AND NOT was_lost AND (settled_at IS NOT NULL OR id <= ?) ORDER BY id DESC LIMIT 1', id, seen)
      return last ? last.from_achat === 1 || (restartedAt ?? 0) > last.written_at : restartedAt !== null
    },

    /** Whether anything, from a person or from us, has reached the session since it last ended a turn with words. What's up to
     *  `seen` did, even if we had given it up as lost. */
    hasHeard: async ({id, said_at: saidAt, restarted_at: restartedAt}: Run, seen: number): Promise<boolean> => saidAt === null || (restartedAt ?? 0) > saidAt || await first(`
      SELECT 1 AS found FROM claude_follow_ups WHERE run_id = ?1 AND (id <= ?2 AND settled_at IS NULL OR settled_at > ?3 AND (id <= ?2 OR NOT was_lost))
    `, id, seen, saidAt) !== null,

    /** Whether its last words only said that it goes on with something. */
    wentOn: async ({id, said_at: saidAt}: Run): Promise<boolean> => await first('SELECT 1 AS found FROM claude_said WHERE run_id = ? AND said_at = ? AND goes_on', id, saidAt) !== null,

    /** Who wrote what the session has got since the last words for them with which it was done with a turn. It has all up to `seen`. */
    writers: async ({id}: Run, seen: number): Promise<string[]> => (await all<{sender: string}>(`
      SELECT DISTINCT sender FROM claude_follow_ups WHERE run_id = ?1 AND NOT from_achat AND NOT was_lost
      AND (settled_at IS NULL AND id <= ?2 OR settled_at >= (SELECT coalesce(max(said_at), 0) FROM claude_said WHERE run_id = ?1 AND NOT in_passing AND NOT goes_on))
    `, id, seen)).map(({sender}) => sender),

    /** Whether what a person has written waits for the session's last words. It does if the session got it after `since`, and after the last words with
     *  which it was done with a turn. What it got before `since` does if the session has said nothing to people after that, not even while it went on. */
    hasWritten: async ({id}: Run, seen: number, since: number): Promise<boolean> => await first(`
      SELECT 1 AS found FROM claude_follow_ups WHERE run_id = ?1 AND NOT from_achat AND NOT was_lost
      AND (settled_at IS NULL AND id <= ?2 OR settled_at >= min(
        max(?3, (SELECT coalesce(max(said_at), 0) FROM claude_said WHERE run_id = ?1 AND NOT in_passing AND NOT goes_on)),
        (SELECT coalesce(max(said_at), 0) FROM claude_said WHERE run_id = ?1 AND NOT goes_on)))
    `, id, seen, since) !== null,

    // From here on: talking with its session.

    /** The session called. If it had ended, it's back, unless it was told to stop. */
    heard: ({id}: Run, now: number) => run('UPDATE claude_runs SET heard_at = ?1, active_at = ?1, ended_at = CASE WHEN stop_at IS NULL THEN NULL ELSE ended_at END WHERE id = ?2', now, id),
    /** Returns how many there are now. */
    addStep: async ({id}: Run, step: string): Promise<number> => (await first<{count: number}>(
      "UPDATE claude_runs SET steps = json_insert(steps, '$[#]', ?) WHERE id = ? RETURNING json_array_length(steps) AS count", step, id))!.count,
    /** False if there's something the session hasn't got yet, so that it stays. */
    end: async ({id}: Run, now: number): Promise<boolean> => await first(`
      UPDATE claude_runs SET ended_at = ?1 WHERE id = ?2
      AND NOT EXISTS (SELECT 1 FROM claude_follow_ups WHERE run_id = ?2 AND settled_at IS NULL) RETURNING id
    `, now, id) !== null,
    askToStop: async ({id}: Pick<Run, 'id'>, now: number): Promise<void> => {
      await run('UPDATE claude_runs SET stop_at = coalesce(stop_at, ?) WHERE id = ?', now, id)
      // Written before the stop, and overtaken by it.
      await run('UPDATE claude_follow_ups SET settled_at = ?, was_lost = 1 WHERE run_id = ? AND settled_at IS NULL', now, id)
    },

    /** Those of these messages that a session got, or was to get. */
    followUpsAmong: async (eventIds: string[]) => (await all<{event_id: string}>('SELECT event_id FROM claude_follow_ups WHERE NOT (is_aside AND was_lost) AND event_id IN (SELECT value FROM json_each(?))', JSON.stringify(eventIds))).map(({event_id: id}) => id),
    hasFollowUp: async (eventId: string) => await first('SELECT 1 AS found FROM claude_follow_ups WHERE event_id = ?', eventId) !== null,
    /** False if the session ended a moment ago. One statement, and so is `end`: what's written while
     *  a session is leaving either reaches it, or is known not to. */
    addFollowUp: async ({id}: Run, {event_id: event, sender, text, refers_to: others, written_at: at, from_achat: fromAchat, is_aside: isAside = 0}: NewFollowUp): Promise<boolean> => await first(`
      INSERT INTO claude_follow_ups (run_id, event_id, sender, text, refers_to, written_at, from_achat, is_aside)
      SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8 WHERE EXISTS (SELECT 1 FROM claude_runs WHERE id = ?1 AND ended_at IS NULL AND stop_at IS NULL)
      ON CONFLICT (event_id) DO UPDATE SET run_id = run_id RETURNING id
    `, id, event, sender, text, others, at, fromAchat, isAside) !== null,
    /** For the next session in the thread, which gets it with the rest of what was said there. */
    keepAside: ({id}: Run, {event_id: event, sender, text, refers_to: others, written_at: at}: NewFollowUp, now: number) => run(`
      INSERT INTO claude_follow_ups (run_id, event_id, sender, text, refers_to, written_at, is_aside, settled_at, was_lost)
      VALUES (?, ?, ?, ?, ?, ?, 1, ?, 1) ON CONFLICT (event_id) DO NOTHING`, id, event, sender, text, others, at, now),
    /** `inPassing`: they aren't what it ended a turn with. `withheld`: nor were they posted. `goesOn`: they end a turn, but not its work.
     *  Returns when they were first said: again, because our answer got lost, they're no word on what came in between. */
    keepWords: async ({id}: Run, saidId: string, text: string, {inPassing, withheld, goesOn}: {inPassing: boolean; withheld: boolean; goesOn: boolean}, now: number): Promise<number> => (await first<{said_at: number}>(
      'INSERT INTO claude_said (run_id, said_id, text, in_passing, goes_on, said_at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT DO UPDATE SET text = text RETURNING said_at', id, saidId, text, withheld ? WITHHELD : inPassing ? 1 : 0, goesOn ? 1 : 0, now))!.said_at,
    /** What became of these words if they were kept before. Null if they weren't. */
    keptAs: async ({id}: Run, saidId: string): Promise<'posted' | 'withheld' | null> => {
      const kept = await first<{in_passing: number}>('SELECT in_passing FROM claude_said WHERE run_id = ? AND said_id = ?', id, saidId)
      return kept && (kept.in_passing === WITHHELD ? 'withheld' : 'posted')
    },
    /** What was said between a session and whoever wrote to it, also what it no longer got. `asker` is who “they” are. */
    conversation: async ({id, asker: askedThen}: Run, asker: string, owner: string) => {
      // Unmarked, it was by whoever asked then. A quoted one is Claude's.
      const asTheyKnow = (text: string) => (asker === askedThen || text.startsWith('│') || text.startsWith('(by somebody else') ? text : BY_ANOTHER + text)
      const rows = await all<{who: 'they' | 'the owner' | 'somebody else' | 'session' | 'achat'; text: string; refers_to: string; is_aside: number; pictures: string; extensions: string}>(`
        SELECT who, text, refers_to, is_aside, pictures, extensions FROM (SELECT CASE WHEN from_achat THEN 'achat' WHEN sender = ?2 THEN 'they' WHEN sender = ?3 THEN 'the owner' ELSE 'somebody else' END AS who,
            text, CASE WHEN from_achat THEN '[]' ELSE refers_to END AS refers_to, is_aside, written_at AS at,
            (SELECT json_group_array(id) FROM claude_pictures WHERE event_id = f.event_id AND hash IS NULL) AS pictures,
            (SELECT json_group_array(id) FROM claude_pictures WHERE event_id = f.event_id AND hash IS NOT NULL) AS extensions FROM claude_follow_ups f WHERE run_id = ?1
          UNION ALL SELECT 'session', CASE in_passing WHEN ${WITHHELD} THEN '${UNREAD}' ELSE '' END || text, '[]', 0, said_at,
            (SELECT json_group_array(id) FROM claude_pictures WHERE event_id = ${SAID_IN('?1', 'said_id')} AND hash IS NULL),
            (SELECT json_group_array(id) FROM claude_pictures WHERE event_id = ${SAID_IN('?1', 'said_id')} AND hash IS NOT NULL) FROM claude_said WHERE run_id = ?1) ORDER BY at
      `, id, asker, owner)
      return rows.map(({who, text, refers_to: others, is_aside: isAside, pictures, extensions}) => ({
        isAside: isAside === 1,
        // Marked for the session of whoever had asked then.
        words: {who, text: isAside && who === 'they' ? withoutMark(text) : text, ...(others !== '[]' && {refers_to: (JSON.parse(others) as string[]).map(text => asTheyKnow(isAside && text.length > MAX_QUOTED ? `${text.slice(0, MAX_QUOTED)}…` : text))}), ...(pictures !== '[]' && {pictures: JSON.parse(pictures) as number[]}), ...(extensions !== '[]' && {extensions: JSON.parse(extensions) as number[]})},
      }))
    },
    /** What the last session in this thread asked at the end, before `at`, if that's still open: it's at most three days old, nobody has told it to stop,
     *  and nothing that a person wrote after that has reached it. What it said in passing after that doesn't count. */
    openQuestion: async (thread: string, at: number): Promise<{run_id: string; text: string} | null> => {
      const last = await first<{run_id: string; text: string}>(`
        SELECT s.run_id, s.text FROM claude_said s JOIN claude_runs r ON r.id = s.run_id
        WHERE r.id = ${latestIn('?1')} AND r.stop_at IS NULL AND s.said_at <= ?2 AND s.said_at > ?2 - ${3 * DAY}
        AND s.rowid = (SELECT rowid FROM claude_said WHERE run_id = r.id AND NOT in_passing ORDER BY said_at DESC, rowid DESC LIMIT 1)
        AND NOT EXISTS (SELECT 1 FROM claude_follow_ups f WHERE f.run_id = r.id AND NOT f.from_achat AND NOT f.is_aside AND NOT f.was_lost
          AND f.written_at > s.said_at AND coalesce(f.settled_at, ?2) > s.said_at) -- by both clocks, because the writer's may be ahead
      `, thread, at)
      return last && endsInQuestion(last.text) ? last : null
    },
    /** The latest one in a thread that didn't fail to start. */
    latest: (thread: string) => first(`SELECT * FROM claude_requests WHERE id = ${latestIn('?1')}`, thread),
    waiting: ({id}: Run) => all<FollowUp>('SELECT * FROM claude_follow_ups WHERE run_id = ? AND settled_at IS NULL ORDER BY id', id),
    /** The session has all up to `seen`. Returns those that are news. */
    taken: ({id}: Run, seen: number, now: number) => all<FollowUp>(
      'UPDATE claude_follow_ups SET settled_at = ? WHERE run_id = ? AND id <= ? AND settled_at IS NULL RETURNING *', now, id, seen),
    /** Notes that something was written in the thread, for everything asked for there before. */
    written: (thread: string, eventId: string, at: number) => run(
      'UPDATE claude_runs SET written_at = max(coalesce(written_at, 0), ?1) WHERE thread_id = ?2 AND event_id != ?3 AND min(coalesce(asked_at, created_at), created_at) <= ?1', at, thread, eventId),
    /** Whether something was written that a pull request opened at `since` may not have in it: it came
     *  later, or the last thing isn't known to have reached this session, whatever kept it from that. */
    hasNews: async ({id}: Run, since: number) => await first(`
      SELECT 1 AS found FROM claude_runs WHERE id = ?1
      AND (written_at > ?2 OR EXISTS (SELECT 1 FROM claude_follow_ups WHERE run_id = ?1 AND NOT from_achat AND (settled_at IS NULL OR was_lost))
        OR (written_at IS NOT NULL AND NOT EXISTS (SELECT 1 FROM claude_follow_ups WHERE run_id = ?1 AND NOT from_achat AND claude_follow_ups.written_at = claude_runs.written_at)))
    `, id, since) !== null,
    /** Follow-ups for sessions that haven't called since `since`. */
    lost: (since: number) => all<FollowUp & {thread_id: string}>(`
      SELECT f.*, r.thread_id FROM claude_follow_ups f JOIN claude_runs r ON r.id = f.run_id
      WHERE f.settled_at IS NULL AND f.written_at < ?1 AND max(r.created_at, coalesce(r.heard_at, 0), coalesce(r.restarted_at, 0)) < ?1 ORDER BY f.id
    `, since),
    /** Before the session can hear of them. Gives the number of each by its address. */
    addFiles: async (thread: string, eventId: string, files: Passed[]): Promise<ReadonlyMap<string, number>> => {
      if (files.length) await run("INSERT INTO claude_pictures (thread_id, event_id, url, hash) SELECT ?, ?, value ->> 'url', value ->> 'hash' FROM json_each(?) WHERE true ORDER BY key ON CONFLICT (event_id, url) DO NOTHING", thread, eventId, JSON.stringify(files))
      return numbersOf(eventId)
    },
    numbersOf,
    /** How many extensions a session has handed in, or how many pictures of them. */
    handedIn: async ({id}: Run, arePictures: boolean): Promise<number> =>
      (await first<{count: number}>(`SELECT count(*) AS count FROM claude_pictures WHERE (event_id = ${HANDED_IN('?1')} OR event_id LIKE 'said ' || ?1 || ' %') AND (hash IS NULL) = ?2`, id, arePictures ? 1 : 0))!.count,
    /** What a session hands in, until its words bring it. Gives its number. */
    addHandedIn: async ({id, thread_id: thread}: Run, {url, hash}: Passed): Promise<number> =>
      (await first<{id: number}>(`INSERT INTO claude_pictures (thread_id, event_id, url, hash) VALUES (?, ${HANDED_IN('?')}, ?, ?) RETURNING id`, thread, id, url, hash))!.id,
    /** What these words of the session bring, also for the next one in the thread. Null if this session has handed in nothing by that number, or other words have brought it. */
    bring: ({id: run}: Run, saidId: string, number: number, isPicture: boolean) => first<Passed>(
      `UPDATE claude_pictures SET event_id = ${SAID_IN('?1', '?2')} WHERE id = ?3 AND event_id IN (${HANDED_IN('?1')}, ${SAID_IN('?1', '?2')}) AND (hash IS NULL) = ?4 RETURNING url, hash`, run, saidId, number, isPicture ? 1 : 0),
    /** All of a thread, in one query, like the others here: there's a limit on how many a call may make. */
    files: (thread: string) => all<{id: number; event_id: string; hash: string | null}>('SELECT id, event_id, hash FROM claude_pictures WHERE thread_id = ? ORDER BY id', thread),
    /** Null unless it was meant for a session in the same thread. */
    file: ({thread_id: thread}: Run, id: number) => first<Passed>('SELECT url, hash FROM claude_pictures WHERE id = ? AND thread_id = ?', id, thread),
    /** False if that was a moment ago: each look asks GitHub, which answers us only so often. */
    mayLook: async ({id}: Run, now: number): Promise<boolean> => await first(
      'UPDATE claude_runs SET looked_at = ?1 WHERE id = ?2 AND coalesce(looked_at, 0) <= ?1 - 4000 RETURNING id', now, id) !== null, // less than the hook's pause
    shown: ({id}: Run) => all<Shown>('SELECT name, blob, nth FROM claude_shown WHERE run_id = ?', id),
    /** Before it's posted: from here on nobody knows which one people see last. */
    beginShowing: ({id}: Run, {name, blob, nth}: Shown) => run(`
      INSERT INTO claude_shown (run_id, name, blob, nth) VALUES (?1, ?2, '?' || ?3, ?4)
      ON CONFLICT (run_id, name) DO UPDATE SET blob = excluded.blob, nth = max(nth, excluded.nth)`, id, name, blob, nth),
    /** After it. If another call has posted something else meanwhile, it stays uncertain, and the next one posts the true one again. */
    wasShown: ({id}: Run, {name, blob, nth}: Shown) => run(
      "UPDATE claude_shown SET blob = CASE WHEN nth = ?4 AND blob IN (?3, '?' || ?3) THEN ?3 ELSE '?' END WHERE run_id = ?1 AND name = ?2", id, name, blob, nth),
    giveUp: (id: number, now: number) => run('UPDATE claude_follow_ups SET settled_at = ?, was_lost = 1 WHERE id = ?', now, id),
  }
}
export type Runs = ReturnType<typeof connectRuns>

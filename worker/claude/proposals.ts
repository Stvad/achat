// The pull requests that we follow in the chat. The table is in worker/migrations/0006_claude_proposals.sql.
import type {Database} from '../database'
import type {Signature} from './early'

const MINUTE = 60 * 1000
const HOUR = 60 * MINUTE
const DAY = 24 * 60 * MINUTE

export interface Proposal {
  number: number
  /** The request it came from. Null if it didn't start in the chat. */
  run_id: string | null
  state: 'open' | 'merged' | 'closed'
  looked_at: number | null
  /** For one without a request: the message about it in the room. */
  message_id: string | null
  /** Why it waits for the owner whatever it changes. Finishes the sentence "because …". */
  look_because: string | null
  /** When its request's thread last heard that it's there or how it is. Null if it hasn't. For one without a request:
   *  differs each time that the message about it was changed. */
  announced_at: number | null
  overdue_at: number | null
  reported: string | null
  merged_sha: string | null
  merged_at: number | null
  live_at: number | null
  deploy_failed_at: number | null
  /** When it last passed, or a person said what to do. Repairs from before that don't count. */
  fresh_at: number | null
  /** Its latest commit, and when we first saw that. */
  seen_sha: string | null
  seen_at: number | null
  is_draft: number
  /** What the last look found that could be merged, now or once its checks pass: `Found` as JSON. */
  found: string | null
  /** The message that has asked the owner since before the checks passed. Null if there's none that counts. */
  offer_id: string | null
  /** The message about it while there's no `offer_id`: it asked only after they had passed, or asks for nothing now. */
  result_id: string | null
  /** Why that one no longer counts, until the chat has heard. */
  ended_because: string | null
  /** How often `offer_id` has begun to ask. */
  asks: number
  /** Why the owner's approval no longer counts, until they've heard that it takes another one (owed.ts). Finishes "because …". */
  owed_because: string | null
  /** What they had approved, by `keyOf` in early.ts. */
  owed_about: string | null
  owed_at: number | null
  /** When they heard that it can't be approved again yet. */
  owed_told_at: number | null
  /** Since when GitHub hasn't said what an automatic review found in it. Null if it did the last time. */
  review_unread_at: number | null
}
/** One time that a session was told what's wrong with a pull request. */
export interface Repair {
  id: number
  number: number
  sha: string
  key: string
  at: number
  is_start: number
  problem: string | null
  was_lost: number
  /** When it was written down for the session that was there. Null if it wasn't. */
  follow_up_at: number | null
  /** When that session had it. */
  heard_at: number | null
}

/** In `reported`, before a time: what the message about it says may be something else. */
export const UNSHOWN = '-unshown-'
/** SQL: the owner has heard of an approval that no longer counts. */
const SETTLED = 'owed_because = NULL, owed_about = NULL, owed_at = NULL, owed_told_at = NULL'
/** SQL: whether it's noted that GitHub has merged it, before all that follows from that is done. */
const NOT_MERGED = "coalesce(reported, '') NOT LIKE '%-merged'"
/** The same for one that was read. */
export const isMerged = ({state, reported}: Proposal): boolean => state === 'merged' || !!reported?.endsWith('-merged')
const NOTE_MERGED = `reported = CASE WHEN ${NOT_MERGED} THEN coalesce(reported, '') || '-merged' ELSE reported END`

export const connectProposals = (db: Database) => {
  const first = (sql: string, ...values: (string | number | null)[]) => db.prepare(sql).bind(...values).first<Proposal>()
  const all = async <Row>(sql: string, ...values: (string | number)[]) => (await db.prepare(sql).bind(...values).all<Row>()).results
  return {
    byNumber: (number: number) => first('SELECT * FROM claude_proposals WHERE number = ?', number),
    /** The one without a request that a message in the room is about. */
    byMessage: (id: string) => first('SELECT * FROM claude_proposals WHERE message_id = ?', id),
    /** Or the one that's there already. */
    begin: async ({number, run_id: run, look_because: because}: Pick<Proposal, 'number' | 'run_id' | 'look_because'>): Promise<Proposal> => (await first(
      "INSERT INTO claude_proposals (number, run_id, state, look_because) VALUES (?, ?, 'open', ?) ON CONFLICT (number) DO UPDATE SET number = number RETURNING *", number, run, because))!,
    /** Does nothing if another message has come up since `old` was read: then `change` is about an old one. */
    update: async (old: Proposal, change: Partial<Omit<Proposal, 'number'>>): Promise<Proposal> => {
      const names = Object.keys(change) as (keyof typeof change)[]
      await db.prepare(`UPDATE claude_proposals SET ${names.map(name => `${name} = ?`).join(', ')} WHERE number = ? AND message_id IS ?`)
        .bind(...names.map(name => change[name]!), old.number, old.message_id).run()
      return {...old, ...change}
    },
    /** Too late once it's merged or closed: a slower look must not change what the page shows of that. */
    noteFound: async (old: Proposal, found: string | null): Promise<Proposal> => {
      await db.prepare("UPDATE claude_proposals SET found = ? WHERE number = ? AND message_id IS ? AND state = 'open'").bind(found, old.number, old.message_id).run()
      return {...old, found}
    },
    /** Notes on which device the owner signed the commit that is merged now. Too late if it's known to be merged. */
    sign: (number: number, sha: string, device: string) => db.prepare(`UPDATE claude_proposals SET signed_by = ?, signed_sha = ? WHERE number = ? AND state != 'merged' AND ${NOT_MERGED}`).bind(device, sha, number).run(),
    /** GitHub has merged it by this signature, so from now on no other counts. */
    signMerged: (number: number, sha: string, device: string) => db.prepare(`UPDATE claude_proposals SET signed_by = ?, signed_sha = ?, ${NOTE_MERGED} WHERE number = ?`).bind(device, sha, number).run(),
    /** It wasn't merged after all. Leaves the note of a device with another name, which may be merging it, and of whichever has merged it. */
    unsign: (number: number, sha: string, device: string) => db.prepare(`UPDATE claude_proposals SET signed_by = NULL WHERE number = ? AND signed_sha = ? AND signed_by = ? AND state != 'merged' AND ${NOT_MERGED}`).bind(number, sha, device).run(),
    signerOf: async (number: number, sha: string) => (await db.prepare('SELECT signed_by FROM claude_proposals WHERE number = ? AND signed_sha = ?').bind(number, sha).first<{signed_by: string | null}>())?.signed_by ?? null,
    // Several looks come at once, so each of these is one statement that says whether it did something.
    /** False if somebody else has asked in the meantime. */
    beginOffer: async ({number, announced_at: announcedAt}: Proposal, message: string, reported: string, now: number): Promise<boolean> => {
      // One that a version before this left behind was for something else, though it may be the same message.
      await db.prepare('DELETE FROM claude_signed WHERE pull = ?1 AND EXISTS (SELECT 1 FROM claude_proposals WHERE number = ?1 AND offer_id IS NULL)').bind(number).run()
      return await first(
      'UPDATE claude_proposals SET offer_id = ?, reported = ?, announced_at = ?, asks = asks + 1 WHERE number = ? AND offer_id IS NULL AND ended_because IS NULL AND announced_at IS ? RETURNING *', message, reported, now, number, announcedAt) !== null
    },
    moveOffer: async ({number, offer_id: offer, asks, reported: old}: Proposal, reported: string | null): Promise<boolean> => await first(
      'UPDATE claude_proposals SET reported = ? WHERE number = ? AND offer_id = ? AND asks = ? AND reported IS ? AND ended_because IS NULL RETURNING *', reported, number, offer, asks, old) !== null,
    /** Has every look that's changing a message about it notice that it's merged. */
    noteMerged: (number: number) => db.prepare(`UPDATE claude_proposals SET ${NOTE_MERGED} WHERE number = ?`).bind(number).run(),
    /** For the message about one without a request. False if another look has changed something in the meantime, or has seen another state. */
    moveReported: async ({number, message_id: message, reported: old, state, seen_sha: sha, is_draft: isDraft}: Proposal, reported: string | null, announcedAt: number | null): Promise<boolean> => await first(
      "UPDATE claude_proposals SET reported = ?, announced_at = ? WHERE number = ? AND message_id IS ? AND reported IS ? AND state = ? AND seen_sha IS ? AND is_draft IS ? RETURNING *", reported, announcedAt, number, message, old, state, sha, isDraft) !== null,
    /** Makes `message` the one about it, in place of the one in `old`. False if there's another by now, or it's over. */
    beginMessage: async ({number, message_id: old}: Proposal, message: string, reported: string): Promise<boolean> => await first(
      "UPDATE claude_proposals SET message_id = ?1, reported = CASE WHEN message_id IS ?1 THEN reported ELSE ?2 END WHERE number = ?3 AND (message_id IS ?4 OR message_id = ?1) AND state = 'open' RETURNING *", message, reported, number, old) !== null,
    /** Has what the message about it says be said again at the next look, and any look that's changing it notice: an edit of a
     *  slower one may have come after the last. Not once the thread was told that it can't go in: what's noted of that has to stay. */
    unshow: (number: number, now: number) => db.prepare(`UPDATE claude_proposals SET reported = coalesce(reported, '') || ? WHERE number = ? AND state = 'open' AND ${NOT_MERGED} AND coalesce(reported, '') NOT LIKE '%-gave-up'`).bind(`${UNSHOWN}${now}`, number).run(),
    /** Notes in the same step that the owner had approved it, so that nothing that fails after that can hide it. The first reason stays. */
    endOffer: async ({number, offer_id: offer, asks}: Proposal, why: string, now: number): Promise<boolean> => {
      const signed = 'FROM claude_signed WHERE pull = ?2 AND message_id IS ?3'
      return await first(`
        UPDATE claude_proposals SET ended_because = ?1, owed_because = CASE WHEN EXISTS (SELECT 1 ${signed}) THEN coalesce(owed_because, ?1) ELSE owed_because END,
        owed_at = CASE WHEN EXISTS (SELECT 1 ${signed}) THEN coalesce(owed_at, ?5) ELSE owed_at END, owed_about = coalesce((SELECT about ${signed}), owed_about)
        WHERE number = ?2 AND offer_id IS ?3 AND asks = ?4 AND ended_because IS NULL RETURNING *
      `, why, number, offer, asks, now) !== null
    },
    /** Null if another look has done it, and perhaps asked anew since, or if it's merged. */
    closeOffer: async ({number, offer_id: offer, asks}: Proposal): Promise<Proposal | null> => {
      // The same message may ask anew by now, and have another approval.
      await db.prepare('DELETE FROM claude_signed WHERE pull = ?1 AND message_id IS ?2 AND EXISTS (SELECT 1 FROM claude_proposals WHERE number = ?1 AND offer_id IS ?2 AND asks = ?3 AND ended_because IS NOT NULL)').bind(number, offer, asks).run()
      // The mark of a slow edit stays (`unshow`).
      return first(`UPDATE claude_proposals SET result_id = coalesce(offer_id, result_id), offer_id = NULL, ended_because = NULL, reported = CASE WHEN reported LIKE '%${UNSHOWN}%' THEN substr(reported, instr(reported, '${UNSHOWN}')) END WHERE number = ? AND offer_id IS ? AND asks = ? AND ended_because IS NOT NULL AND ${NOT_MERGED} RETURNING *`, number, offer, asks)
    },
    /** Takes back an approval whose device was removed, and notes that for the owner. */
    dropRemoved: (number: number, now: number) => db.batch([
      db.prepare(`
        UPDATE claude_proposals SET owed_because = coalesce(owed_because, 'the device that approved it was removed'), owed_at = coalesce(owed_at, ?1), owed_about = (SELECT about FROM claude_signed WHERE pull = ?2)
        WHERE number = ?2 AND ${NOT_MERGED} AND EXISTS (SELECT 1 FROM claude_signed WHERE pull = ?2 AND passkey NOT IN (SELECT id FROM merge_passkeys))
      `).bind(now, number),
      db.prepare('DELETE FROM claude_signed WHERE pull = ? AND passkey NOT IN (SELECT id FROM merge_passkeys)').bind(number),
    ]),
    forgetSignature: (number: number) => db.prepare('DELETE FROM claude_signed WHERE pull = ?').bind(number).run(),
    /** Earlier pull requests for the same request that still ask, or whose approval the owner hasn't heard of. But not one
     *  that's merged: that can't be ended. */
    replaced: (run: string, number: number) => all<Proposal>(`SELECT * FROM claude_proposals WHERE run_id = ? AND number < ? AND (offer_id IS NOT NULL OR owed_at IS NOT NULL) AND ${NOT_MERGED}`, run, number),
    /** Has what the owner is to hear about one said about the one that replaces it. */
    passOn: (from: number, to: number) => db.batch([
      db.prepare('UPDATE claude_proposals SET (owed_because, owed_about, owed_at) = (SELECT coalesce(claude_proposals.owed_because, old.owed_because), coalesce(claude_proposals.owed_about, old.owed_about), coalesce(claude_proposals.owed_at, old.owed_at) FROM claude_proposals old WHERE old.number = ?1) WHERE number = ?2').bind(from, to),
      db.prepare(`UPDATE claude_proposals SET ${SETTLED} WHERE number = ?`).bind(from),
    ]),
    /** Notes that the owner had approved it, and that this no longer counts. The first reason stays. The next look sees when to say it. */
    owe: (number: number, about: string, because: string, now: number) => db.prepare(`UPDATE claude_proposals SET owed_because = coalesce(owed_because, ?1), owed_about = ?4, owed_at = coalesce(owed_at, ?2), look_at = min(coalesce(look_at, ?2 + ${MINUTE}), ?2 + ${MINUTE}) WHERE number = ?3 AND state != 'merged' AND ${NOT_MERGED}`).bind(because, now, number, about).run(),
    /** They've heard of that, but not of what has ended since. */
    settle: (number: number, since: number) => db.prepare(`UPDATE claude_proposals SET ${SETTLED} WHERE number = ? AND owed_at = ?`).bind(number, since).run(),
    noteWaiting: (number: number, now: number) => db.prepare('UPDATE claude_proposals SET owed_told_at = ? WHERE number = ? AND owed_at IS NOT NULL').bind(now, number).run(),
    /** Whether an approval of it is being worked on, or has come to nothing and the owner is about to hear why (merge/orders.ts). */
    isBeingMerged: async (number: number, now: number) => await db.prepare(`
      SELECT 1 FROM merge_used AS one WHERE approved IS NOT NULL AND json_extract(approved, '$.pull') = ?1 AND at > ?2 AND (ended_at IS NULL OR (words IS NOT NULL AND heard_at IS NULL
      AND NOT EXISTS (SELECT 1 FROM merge_used WHERE at > one.at AND json_extract(approved, '$.pull') = ?1)))
    `).bind(number, now - HOUR).first() !== null,
    /** In place of an earlier one. False if the message no longer asks for the same as when it was approved (`asks`), or the device was removed. Ends the order
     *  that it comes from (merge/orders.ts) in the same step: once the chat has taken this back, that mustn't bring it up again. */
    keepSignature: async ({pull, message_id: message, passkey, about, after_id: after}: Omit<Signature, 'device'>, asks: number, once: string, now: number): Promise<boolean> => {
      await db.batch([
        db.prepare(`
          UPDATE merge_used SET ended_at = ?1 WHERE once = ?2 AND ended_at IS NULL AND passkey = ?3 AND passkey IN (SELECT id FROM merge_passkeys)
          AND EXISTS (SELECT 1 FROM claude_proposals WHERE number = ?4 AND offer_id = ?5 AND asks = ?6 AND ended_because IS NULL)
        `).bind(now, once, passkey, pull, message, asks),
        db.prepare(`
          INSERT INTO claude_signed (pull, message_id, passkey, about, after_id) SELECT ?1, ?2, ?3, ?4, ?5
          WHERE EXISTS (SELECT 1 FROM merge_used WHERE once = ?6 AND ended_at = ?7 AND words IS NULL)
          ON CONFLICT (pull) DO UPDATE SET message_id = ?2, passkey = ?3, about = ?4, after_id = ?5
        `).bind(pull, message, passkey, about, after, once, now),
        // So the last one no longer matters.
        db.prepare(`UPDATE claude_proposals SET ${SETTLED} WHERE number = ? AND EXISTS (SELECT 1 FROM merge_used WHERE once = ? AND ended_at = ? AND words IS NULL)`).bind(pull, once, now),
      ])
      return await db.prepare('SELECT 1 FROM merge_used WHERE once = ? AND ended_at = ? AND words IS NULL').bind(once, now).first() !== null
    },
    mayMerge: async (passkey: string) => await db.prepare('SELECT 1 FROM merge_passkeys WHERE id = ?').bind(passkey).first() !== null,
    /** Null also if the device has been removed since. */
    signature: (number: number) => db.prepare('SELECT s.*, p.name AS device FROM claude_signed s JOIN merge_passkeys p ON p.id = s.passkey WHERE s.pull = ?').bind(number).first<Signature>(),
    repairs: (number: number) => all<Repair>(`
      SELECT r.id, r.number, r.sha, r.key, r.at, r.is_start, r.problem, max(r.was_lost, coalesce(f.was_lost, 0)) AS was_lost, f.written_at AS follow_up_at, f.settled_at AS heard_at
      FROM claude_repairs r LEFT JOIN claude_follow_ups f ON f.event_id = 'repair-' || r.id WHERE r.number = ? ORDER BY r.id
    `, number),
    /** Its id, or null if another look was faster, or sessions were started too often today. One
     *  statement, because several looks come at once, and each start costs something. */
    claimRepair: async ({number, sha, key, at, is_start: isStart}: Pick<Repair, 'number' | 'sha' | 'key' | 'at' | 'is_start'>, dailyLimit: number): Promise<number | null> => (await db.prepare(`
      INSERT INTO claude_repairs (number, sha, key, at, is_start) SELECT ?1, ?2, ?3, ?4, ?5
      WHERE NOT EXISTS (SELECT 1 FROM claude_repairs WHERE number = ?1 AND NOT was_lost AND at > ?4 - ${MINUTE})
      AND (?5 = 0 OR (SELECT COUNT(*) FROM claude_repairs WHERE is_start AND problem IS NULL AND NOT was_lost AND at > ?4 - ${DAY}) < ?6)
      RETURNING id
    `).bind(number, sha, key, at, isStart, dailyLimit).first<{id: number}>())?.id ?? null,
    repairRefused: (id: number, problem: string) => db.prepare('UPDATE claude_repairs SET problem = ? WHERE id = ?').bind(problem, id).run(),
    repairLost: (id: number) => db.prepare('UPDATE claude_repairs SET was_lost = 1 WHERE id = ?').bind(id).run(),
    /** A person said what to do about the pull request of a request, so all of it is worth another try. If the thread was told that
     *  it can't go in, a new message has to put that right. */
    freshen: (runId: string, now: number) => db.prepare("UPDATE claude_proposals SET fresh_at = ?, result_id = CASE WHEN reported LIKE '%-gave-up' THEN NULL ELSE result_id END, reported = CASE WHEN reported LIKE '%-gave-up' THEN NULL ELSE reported END WHERE run_id = ? AND state = 'open'").bind(now, runId).run(),
    /** The main branch has moved, so each may have a conflict now, or a result that couldn't be had a moment ago. */
    lookAtAll: (now: number) => db.prepare("UPDATE claude_proposals SET look_at = ?, look_tries = 0 WHERE state = 'open'").bind(now).run(),
    lookAt: (number: number, at: number) => db.prepare("UPDATE claude_proposals SET look_at = min(coalesce(look_at, ?1), ?1) WHERE number = ?2 AND state = 'open'").bind(at, number).run(),
    /** Notes whether that could be read, and returns since when it couldn't, or null. */
    reviewRead: async ({number, review_unread_at: before}: Proposal, isRead: boolean, now: number): Promise<number | null> => {
      if (isRead && before === null) return null
      return (await first('UPDATE claude_proposals SET review_unread_at = CASE WHEN ? THEN NULL ELSE coalesce(review_unread_at, ?) END WHERE number = ? RETURNING *', isRead ? 1 : 0, now, number))!.review_unread_at
    },
    /** The session of a request said something or left. If it had findings to look into, that may be its answer. */
    lookAfterReview: (runId: string, now: number) => db.prepare(`
      UPDATE claude_proposals SET look_at = ?1 WHERE run_id = ?2 AND state = 'open' AND EXISTS (SELECT 1 FROM claude_repairs r WHERE r.number = claude_proposals.number AND r.key LIKE 'review %')
    `).bind(now, runId).run(),
    /** A look failed. The next one comes after a minute, then two, then four …, and at last with the hourly check. */
    lookAgain: (number: number, now: number) => db.prepare(`
      UPDATE claude_proposals SET look_tries = look_tries + 1, look_at = CASE WHEN look_tries < 6 THEN ?1 + ${MINUTE} * (1 << look_tries) END WHERE number = ?2 AND state = 'open'
    `).bind(now, number).run(),
    looked: (number: number) => db.prepare('UPDATE claude_proposals SET look_tries = 0 WHERE number = ? AND look_tries > 0').bind(number).run(),
    /** Takes those whose time has come, the longest waiting first. */
    due: async (now: number, limit: number) => (await all<{number: number}>(
      "UPDATE claude_proposals SET look_at = NULL WHERE number IN (SELECT number FROM claude_proposals WHERE look_at <= ? AND state = 'open' ORDER BY look_at, looked_at LIMIT ?) RETURNING number", now, limit)).map(({number}) => number),
    /** Makes `message` the one about it, and returns it. */
    movedTo: async (number: number, message: string): Promise<string> => (await first('UPDATE claude_proposals SET message_id = ? WHERE number = ? RETURNING *', message, number))!.message_id!,
    /** Those that we know of among these. */
    among: (numbers: number[]) => all<Proposal>('SELECT * FROM claude_proposals WHERE number IN (SELECT value FROM json_each(?))', JSON.stringify(numbers)),
    /** Which pull requests each thread, or message outside of one, is about. */
    byThread: async (): Promise<Map<string, number[]>> => {
      const threads = new Map<string, number[]>()
      for (const {thread, number} of await all<{thread: string; number: number}>(`
        SELECT r.thread_id AS thread, p.number FROM claude_proposals p JOIN claude_runs r ON r.id = p.run_id
        UNION SELECT message_id, number FROM claude_proposals WHERE message_id IS NOT NULL ORDER BY number
      `)) threads.set(thread, [...threads.get(thread) ?? [], number])
      return threads
    },
    /** Who asked for the change that was merged last in the same thread, if that was after this one. */
    laterAsker: async ({run_id: run, merged_at: at}: Proposal): Promise<string | null> => (await db.prepare(`
      SELECT r.asker FROM claude_proposals p JOIN claude_runs r ON r.id = p.run_id
      WHERE r.thread_id = (SELECT thread_id FROM claude_runs WHERE id = ?) AND p.merged_at > ? ORDER BY p.merged_at DESC LIMIT 1
    `).bind(run, at).first<{asker: string}>())?.asker ?? null,
    /** Merged within that time, and not known to be live. */
    onTheirWay: async (now: number, within = 7 * DAY) => (await all<{number: number}>('SELECT number FROM claude_proposals WHERE merged_at > ? AND live_at IS NULL ORDER BY merged_at LIMIT 3', now - within)).map(({number}) => number),
  }
}
export type Proposals = ReturnType<typeof connectProposals>

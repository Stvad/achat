// How far the newest change of a thread is, as reactions of Claude's to the thread's first message. The homeserver keeps
// them, so that's also where we look up which are there.
import {REACTS_TO} from '../../shared/reactions'
import type {Desk} from './desk'

/** Never a ✅, with which people approve. */
export const MERGED = '🔀'
export const LIVE = '🚀'
/** In such a reaction: the pull request that it's about. */
const PULL = 'dev.achat.pull'

/** Puts `key` there for a pull request, and takes back what's there for others. Safe to repeat. `notify`: whom achat tells
 *  of it, whoever wrote that message. False if there's no such message any more, so that nobody would see it. */
export const mark = async ({matrix, settings}: Desk, thread: string, number: number, key: string, notify?: string): Promise<boolean> => {
  if (!(await matrix.event(thread))?.original.body) return false
  const ours = (await matrix.reactions(thread)).filter(({sender, content}) => sender === settings.claude && typeof content[PULL] === 'number')
  // First, because one sender can't put the same one there twice.
  for (const {id, content} of ours) if (content[PULL] !== number) await matrix.takeBack(id)
  await matrix.react(`claude-pull-${number}-${key}`, thread, key, {[PULL]: number, ...(notify && {[REACTS_TO]: notify})})
  return true
}

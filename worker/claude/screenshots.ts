// What a request's change looks like, from a branch on which its session puts pictures.
import {inThread, tellAsker, type Desk} from './desk'
import type {Run, Shown} from './runs'

const IN_BETWEEN = 'That’s how it looks so far. It’s still being worked on and reviewed, so there’s nothing to approve yet. If you want it different, write that here.'

/** Width and height from the start of a PNG, or null if it isn't one. */
const pngSize = (file: Uint8Array<ArrayBuffer>) => {
  const view = new DataView(file.buffer)
  return file.length > 24 && view.getUint32(0) === 0x89504e47 ? {w: view.getUint32(16), h: view.getUint32(20)} : null
}

/** Posts those that aren't in the thread as they are now, and then does `afterwards`. Returns how many. Safe to repeat, and to
 *  do twice at once: what's posted is noted last, and until then has the same transaction. */
export const showScreenshots = async ({github, matrix, runs}: Desk, run: Run, afterwards?: (occasion: string) => Promise<unknown>): Promise<number> => {
  const before = new Map((await runs.shown(run)).map(one => [one.name, one]))
  const posted: Shown[] = []
  for (const {name, blob, read} of await github.screenshots(`claude/ask-${run.id}-screenshots`)) {
    const last = before.get(name)
    if (last?.blob === blob) continue
    const file = await read()
    const size = pngSize(file)
    if (!size) continue
    const nth = (last?.nth ?? 0) + 1
    await matrix.send(`claude-${run.id}-${name}-${nth}-${blob}`, {
      msgtype: 'm.image', body: name, url: await matrix.upload(file, 'image/png'),
      info: {mimetype: 'image/png', size: file.length, ...size}, 'm.mentions': {}, ...inThread(run.thread_id),
    })
    posted.push({name, blob, nth})
  }
  if (!posted.length) return 0
  await afterwards?.(posted.map(({name, nth, blob}) => `${name}-${nth}-${blob}`).join())
  await runs.keepShown(run, posted)
  return posted.length
}

/** While nobody can approve it: once somebody can, they're posted with what asks for that. */
export const showSoFar = async (desk: Desk, run: Run, seen: number): Promise<number> => {
  if (run.state === 'working' && run.pull_number !== null && run.is_draft !== 1) return 0
  const writers = await desk.runs.writers(run, seen)
  return showScreenshots(desk, run, occasion => tellAsker(desk, run, `so-far-${occasion}`, IN_BETWEEN, writers))
}

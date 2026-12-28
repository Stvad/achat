// What a request's change looks like, from a branch on which its session puts pictures.
import {inThread, tellAsker, type Desk} from './desk'
import type {Run, Shown} from './runs'

const SO_FAR = 'This is how it looks so far, in the pictures below. It’s still being worked on and reviewed, so there’s nothing to approve yet. If you want it different, write that here.'
/** So many of one request are posted before its result. After that, only with it. */
const MANY = 24

/** Width and height from the start of a PNG, or null if it isn't one. */
const pngSize = (file: Uint8Array<ArrayBuffer>) => {
  const view = new DataView(file.buffer)
  return file.length > 24 && view.getUint32(0) === 0x89504e47 ? {w: view.getUint32(16), h: view.getUint32(20)} : null
}

/** Posts those that aren't in the thread as they are now, and returns how many. `begin` comes right before the first one, and not at
 *  all if there's none. If it gives false, none is posted. Safe to repeat, and to do twice at once. */
export const showScreenshots = async ({github, matrix, runs}: Desk, run: Run, begin: (first: string) => Promise<boolean> = async () => true): Promise<number> => {
  const before = new Map((await runs.shown(run)).map(one => [one.name, one]))
  const fresh: (Shown & {content: object})[] = []
  // All of that first, so that nothing that goes wrong here leaves some of them without the others.
  for (const {name, blob, read} of await github.screenshots(`claude/ask-${run.id}-screenshots`)) {
    const last = before.get(name)
    if (last?.blob === blob) continue
    const file = await read()
    const size = pngSize(file)
    if (!size) {
      // Noted all the same, or it would be read each time.
      const one = {name, blob, nth: last?.nth ?? 0}
      await runs.beginShowing(run, one)
      await runs.wasShown(run, one)
      continue
    }
    // The same one again is the same transaction, and any other a new one.
    const nth = !last ? 1 : last.blob === `?${blob}` ? last.nth : last.nth + 1
    fresh.push({name, blob, nth, content: {url: await matrix.upload(file, 'image/png'), info: {mimetype: 'image/png', size: file.length, ...size}}})
  }
  const idOf = ({name, blob, nth}: Shown) => `${nth}-${blob}-${name}`
  if (!fresh.length || !await begin(idOf(fresh[0]))) return 0
  for (const {content, ...one} of fresh) {
    await runs.beginShowing(run, one)
    await matrix.send(`claude-${run.id}-picture-${idOf(one)}`, {msgtype: 'm.image', body: one.name, ...content, 'm.mentions': {}, ...inThread(run.thread_id)})
    await runs.wasShown(run, one)
  }
  return fresh.length
}

/** Then they're posted with what asks for it. */
const canBeApproved = (run: Run) => run.state === 'working' && run.pull_number !== null && run.is_draft !== 1

/** For a change that isn't done. */
export const showSoFar = async (desk: Desk, run: Run, seen: number): Promise<number> => {
  const count = (await desk.runs.shown(run)).reduce((sum, {nth}) => sum + nth, 0)
  if (canBeApproved(run) || count >= MANY || !await desk.runs.mayLook(run, desk.now)) return 0
  return showScreenshots(desk, run, async first => {
    const now = (await desk.runs.byId(run.id))! // that took a while
    if (canBeApproved(now) || now.stop_at !== null) return false
    // Each time, also after a failure: the one from before may be far above by now.
    await tellAsker(desk, run, `so-far-${desk.now}-${first}`, SO_FAR, await desk.runs.writers(run, seen))
    return true
  })
}

// Which code of achat's a scenario runs in its pages, for scripts/browser-touched.mjs. Chromium only.

/** The browser forgets a page's code when it's left, so it's asked this often. */
const ASKED_EVERY_MS = 300

/** By file of the build and by function (`start-end`): the parts in it that ran, as positions in the file. */
export const startRecording = () => {
  const ran = {}
  const pages = []
  const note = ({url, functions}) => {
    const path = /^http:\/\/localhost:\d+(\/assets\/[^?#]+\.js)$/.exec(url)?.[1]
    if (!path) return
    for (const {ranges: [all, ...inner]} of functions) {
      if (!all.count) continue
      const parts = ((ran[path] ??= {})[`${all.startOffset}-${all.endOffset}`] ??= {whole: false, without: null})
      const without = inner.filter(({count}) => !count).map(({startOffset, endOffset}) => [startOffset, endOffset])
      // Left out is only what never ran.
      parts.without = parts.without === null ? without : parts.without.flatMap(([from, to]) => without.flatMap(([start, end]) => (Math.max(from, start) < Math.min(to, end) ? [[Math.max(from, start), Math.min(to, end)]] : [])))
    }
  }
  const follow = async (context, page) => {
    const devtools = await context.newCDPSession(page)
    await devtools.send('Profiler.enable')
    await devtools.send('Profiler.startPreciseCoverage', {callCount: true, detailed: true})
    const ask = async () => (await devtools.send('Profiler.takePreciseCoverage')).result.forEach(note)
    const entry = {ask}
    entry.timer = setInterval(() => { entry.last = ask().catch(() => clearInterval(entry.timer)) }, ASKED_EVERY_MS)
    pages.push(entry)
  }
  return {
    watch: context => context.on('page', page => void follow(context, page).catch(() => {})),
    read: async () => {
      await Promise.all(pages.map(async ({ask, timer, last}) => {
        clearInterval(timer)
        await last
        await ask().catch(() => {}) // the page may be closed
      }))
      return Object.fromEntries(Object.entries(ran).map(([path, all]) => [path, Object.fromEntries(Object.entries(all).map(([name, {without}]) => [name, without]))]))
    },
  }
}

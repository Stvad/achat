// Which code of achat's a scenario runs, for scripts/browser-touched.mjs: in its pages, and in the workers of the engine and for notifications.
// Chromium only.

/** The browser forgets a page's code when it's left, so it's asked this often. */
const ASKED_EVERY_MS = 300

/** What never ran, by file and by function (`start-end`), as positions in the file. Functions that never ran at all are missing. */
export const startRecording = () => {
  const ran = {}
  const asking = []
  const note = ({url, functions}) => {
    const path = /^http:\/\/(?:localhost|127\.0\.0\.1):\d+(\/(?:assets\/|sw)[^?#]*\.js)$/.exec(url)?.[1]
    if (!path) return
    for (const {ranges: [all, ...inner]} of functions) {
      if (!all.count) continue
      const name = `${all.startOffset}-${all.endOffset}`
      const now = inner.filter(({count}) => !count).map(({startOffset, endOffset}) => [startOffset, endOffset])
      const before = (ran[path] ??= {})[name]
      ran[path][name] = before?.flatMap(([from, to]) => now.flatMap(([start, end]) => (Math.max(from, start) < Math.min(to, end) ? [[Math.max(from, start), Math.min(to, end)]] : []))) ?? now
    }
  }
  /** `send` is for a page or a worker. */
  const follow = async send => {
    await send('Profiler.enable')
    await send('Profiler.startPreciseCoverage', {callCount: true, detailed: true})
    const ask = async () => (await send('Profiler.takePreciseCoverage')).result.forEach(note)
    const one = {ask}
    one.timer = setInterval(() => { one.last = ask().catch(() => clearInterval(one.timer)) }, ASKED_EVERY_MS)
    asking.push(one)
  }
  /** Playwright gives no session for a worker, so what's for one goes through that of the page or browser it belongs to. */
  const followWorkers = devtools => {
    const waiting = new Map()
    let last = 0
    devtools.on('Target.receivedMessageFromTarget', ({message}) => {
      const {id, result, error} = JSON.parse(message)
      waiting.get(id)?.(result, error)
      waiting.delete(id)
    })
    devtools.on('Target.attachedToTarget', ({sessionId, targetInfo: {type}}) => {
      if (!['worker', 'service_worker', 'shared_worker'].includes(type)) return
      void follow((method, params = {}) => new Promise((resolve, reject) => {
        waiting.set(++last, (result, error) => (error ? reject(new Error(error.message)) : resolve(result)))
        devtools.send('Target.sendMessageToTarget', {sessionId, message: JSON.stringify({id: last, method, params})}).catch(reject)
      })).catch(() => {})
    })
  }
  const followPage = async (context, page) => {
    const devtools = await context.newCDPSession(page)
    followWorkers(devtools)
    await devtools.send('Target.setAutoAttach', {autoAttach: true, waitForDebuggerOnStart: false, flatten: false})
    await follow((method, params) => devtools.send(method, params))
  }
  const followServiceWorkers = async browser => {
    const devtools = await browser.newBrowserCDPSession()
    followWorkers(devtools)
    devtools.on('Target.targetCreated', ({targetInfo: {type, targetId}}) => { if (type === 'service_worker') devtools.send('Target.attachToTarget', {targetId, flatten: false}).catch(() => {}) })
    await devtools.send('Target.setDiscoverTargets', {discover: true})
  }
  return {
    watch: context => {
      const watch = one => one.on('page', page => void followPage(one, page).catch(() => {}))
      watch(context)
      context.browser().on('context', watch) // those that a scenario opens itself
      void followServiceWorkers(context.browser()).catch(() => {})
    },
    read: async () => {
      await Promise.all(asking.map(async ({ask, timer, last}) => {
        clearInterval(timer)
        const soon = new Promise(resolve => setTimeout(resolve, 2000)) // one that ended gives no answer
        await Promise.race([Promise.resolve(last).then(ask).catch(() => {}), soon])
      }))
      return ran
    },
  }
}

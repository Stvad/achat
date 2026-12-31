// Which code of achat's a scenario runs, for scripts/browser-touched.mjs: in its pages, and in the workers of the engine and for notifications.
// Chromium only.

/** The browser forgets a page's code when it's left. So it's asked before a test leaves one, and this often, because achat also does by itself. */
const ASKED_EVERY_MS = 300
const LEAVES = ['goto', 'reload', 'goBack', 'goForward', 'close']
/** One that has ended may give no answer. */
const PATIENCE_MS = 2000

/** Which pieces of a function didn't run. Of the ranges around a place, the smallest says so: after a wait, a function that itself wasn't
 *  called again has ranges in it that ran. */
const idleIn = ranges => {
  const cuts = [...new Set(ranges.flatMap(({startOffset, endOffset}) => [startOffset, endOffset]))].sort((a, b) => a - b)
  const idle = []
  for (const [i, end] of cuts.entries()) {
    const start = cuts[i - 1]
    if (start === undefined || ranges.findLast(range => range.startOffset <= start && range.endOffset >= end).count) continue
    if (idle.at(-1)?.[1] === start) idle.at(-1)[1] = end
    else idle.push([start, end])
  }
  return idle
}

/** What never ran, by file and by function (`start-end`), as positions in the file. Functions that never ran at all are missing. */
export const startRecording = () => {
  const ran = {}
  const asking = new Map()
  const note = ({url, functions}) => {
    const path = /^http:\/\/(?:localhost|127\.0\.0\.1):\d+(\/(?:assets\/|sw)[^?#]*\.js)$/.exec(url)?.[1]
    if (!path) return
    ran[path] ??= {}
    for (const {ranges} of functions) {
      if (ranges.every(({count}) => !count)) continue
      const name = `${ranges[0].startOffset}-${ranges[0].endOffset}`
      const now = idleIn(ranges)
      const before = ran[path][name]
      ran[path][name] = before?.flatMap(([from, to]) => now.flatMap(([start, end]) => (Math.max(from, start) < Math.min(to, end) ? [[Math.max(from, start), Math.min(to, end)]] : []))) ?? now
    }
  }
  /** `send` is for a page or a worker. */
  const follow = async send => {
    await send('Profiler.enable')
    await send('Profiler.startPreciseCoverage', {callCount: true, detailed: true})
    const ask = async () => (await send('Profiler.takePreciseCoverage')).result.forEach(note)
    const stop = () => {
      clearInterval(timer)
      asking.delete(ask)
    }
    const timer = setInterval(() => void ask().catch(stop), ASKED_EVERY_MS)
    asking.set(ask, stop)
    return stop
  }
  const askAll = () => Promise.race([Promise.allSettled([...asking.keys()].map(ask => ask())), new Promise(resolve => setTimeout(resolve, PATIENCE_MS))])
  const askBefore = (one, names) => {
    for (const name of names) {
      const leave = one[name].bind(one)
      one[name] = async (...args) => {
        await askAll()
        return leave(...args)
      }
    }
  }
  /** Playwright gives no session for a worker, so what's for one goes through that of the page or browser it belongs to. */
  const followWorkers = devtools => {
    const waiting = new Map()
    const stops = new Map()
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
      })).then(stop => stops.set(sessionId, stop)).catch(() => {})
    })
    devtools.on('Target.detachedFromTarget', ({sessionId}) => stops.get(sessionId)?.())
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
      const watch = one => {
        askBefore(one, ['close'])
        one.on('page', page => {
          askBefore(page, LEAVES)
          void followPage(one, page).catch(() => {})
        })
      }
      watch(context)
      context.browser().on('context', watch) // those that a scenario opens itself
      void followServiceWorkers(context.browser()).catch(() => {})
    },
    read: async () => {
      await askAll()
      for (const stop of asking.values()) stop()
      return ran
    },
  }
}

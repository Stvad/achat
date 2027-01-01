// Which code of achat's a scenario runs, for scripts/browser-touched.mjs: in its pages, and in the workers of the engine and for notifications.
// Chromium only.

/** The browser forgets a page's code when it's left. So it's asked before a test leaves one, and this often, because achat also does by itself. */
const ASKED_EVERY_MS = 300
const LEAVES = ['goto', 'reload', 'goBack', 'goForward', 'close']
/** One that has ended may give no answer. */
const PATIENCE_MS = 2000
const BEGINS_MS = 20_000
const OURS = /^http:\/\/(?:localhost|127\.0\.0\.1):\d+\//
/** Until they're recorded, or what runs at their start would be missing. */
const WORKERS_WAIT = {autoAttach: true, waitForDebuggerOnStart: true, flatten: false}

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

/** For the browser that's recorded: V8 uses what it compiled for the page before again, and that has no counters for branches. */
export const RECORDED_WITH = ['--js-flags=--no-compilation-cache']

/** By file and by function (`start-end`), as positions in the file: `idle` is what surely never ran, null if nobody could tell, and it's `unsure`
 *  if the function also ran where only that much is known. Functions that never ran at all are missing. */
export const startRecording = () => {
  const ran = {}
  const asking = new Map()
  const beginning = new Set()
  /** What runs before this is through isn't recorded, so nothing is loaded until then. */
  const begin = work => {
    const one = work.catch(error => { problem ??= error.message }).finally(() => beginning.delete(one))
    beginning.add(one)
  }
  /** Why it isn't whole. Then it says nothing for sure about what the scenario is about. */
  let problem = null
  const note = ({url, functions}) => {
    const path = OURS.test(url) ? /^\/(?:assets\/|sw)[^?#]*\.js$/.exec(url.replace(OURS, '/'))?.[0] : undefined
    if (!path) return
    ran[path] ??= {}
    for (const {ranges, isBlockCoverage} of functions) {
      if (ranges.every(({count}) => !count)) continue
      const one = ran[path][`${ranges[0].startOffset}-${ranges[0].endOffset}`] ??= {idle: null}
      if (!isBlockCoverage) {
        one.unsure = true
        continue
      }
      const now = idleIn(ranges)
      one.idle = one.idle?.flatMap(([from, to]) => now.flatMap(([start, end]) => (Math.max(from, start) < Math.min(to, end) ? [[Math.max(from, start), Math.min(to, end)]] : []))) ?? now
    }
  }
  /** `send` is for a page or a worker. */
  const follow = async send => {
    await send('Profiler.enable')
    // A service worker can't be made to wait, so some of it has run by now. Of that the browser knows only which functions.
    const before = await send('Profiler.getBestEffortCoverage')
    before.result.forEach(note)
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
  const inTime = (work, ms, late) => Promise.race([work, new Promise(resolve => setTimeout(resolve, ms, late))])
  const askAll = async () => {
    if (await inTime(Promise.all(beginning), BEGINS_MS, 'late') === 'late') problem ??= 'It took too long to begin.'
    await inTime(Promise.allSettled([...asking.keys()].map(ask => ask())), PATIENCE_MS)
  }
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
      const send = (method, params = {}) => new Promise((resolve, reject) => {
        waiting.set(++last, (result, error) => (error ? reject(new Error(error.message)) : resolve(result)))
        devtools.send('Target.sendMessageToTarget', {sessionId, message: JSON.stringify({id: last, method, params})}).catch(reject)
      })
      const isOurs = ['worker', 'service_worker', 'shared_worker'].includes(type)
      void (isOurs ? follow(send).then(stop => stops.set(sessionId, stop)) : Promise.resolve()).catch(() => {}).then(() => send('Runtime.runIfWaitingForDebugger')).catch(() => {})
    })
    devtools.on('Target.detachedFromTarget', ({sessionId}) => stops.get(sessionId)?.())
  }
  const followPage = async (context, page) => {
    const devtools = await context.newCDPSession(page)
    followWorkers(devtools)
    // A service worker outlives its page, and when one session with it ends, the browser stops counting for the others too. So it gets its own.
    await devtools.send('Target.setAutoAttach', {...WORKERS_WAIT, filter: [{type: 'service_worker', exclude: true}, {}]})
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
          // One that was closed meanwhile is missing only if it had achat in it, and not a PDF, for example.
          begin(followPage(one, page).catch(error => { if (!page.isClosed() || OURS.test(page.url())) throw error }))
        })
      }
      watch(context)
      context.browser().on('context', watch) // those that a scenario opens itself
      begin(followServiceWorkers(context.browser()))
    },
    read: async () => {
      await askAll()
      for (const stop of asking.values()) stop()
      return {ran, problem}
    },
  }
}

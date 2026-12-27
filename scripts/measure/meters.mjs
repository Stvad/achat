/** Runs in the page, before achat does. */
export const installMeters = () => {
  const now = () => performance.now()
  const frame = () => new Promise(requestAnimationFrame)
  /** Once what was drawn last is on the screen. */
  const painted = done => requestAnimationFrame(() => {
    const {port1, port2} = new MessageChannel()
    port1.onmessage = () => done(now())
    port2.postMessage(null)
  })
  const RealWorker = Worker
  window.Worker = class extends RealWorker {
    constructor(...from) {
      super(...from)
      if (/\/worker/.test(from[0])) window.meters.engine = this // the latest, which achat may have started again
    }
  }
  const marks = {}
  const SHOWN = {rooms: '.rooms a', messages: '.conversation .timeline:not([data-opening]) .message'}
  const seen = new Set()
  let left = null // the conversation that was open at the click, and stays for a moment
  const look = () => {
    for (const [name, what] of Object.entries(SHOWN)) if (!seen.has(name)) {
      const found = document.querySelector(what)
      if (!found || (left && left.contains(found))) continue
      seen.add(name)
      painted(at => { marks[name] = at })
    }
    requestAnimationFrame(look)
  }
  look()
  const keys = []
  addEventListener('keydown', ({timeStamp}) => painted(at => keys.push(at - timeStamp)), true)
  const scroller = () => document.querySelector('.conversation .timeline')
  let asked = 0
  window.meters = {
    marks, keys,
    /** Asks the engine something achat doesn't. */
    ask: (method, params = {}) => new Promise((resolve, reject) => {
      const id = `measure ${++asked}`
      const {engine} = window.meters
      const hear = ({data}) => {
        if (data.id !== id) return
        engine.removeEventListener('message', hear)
        if ('error' in data) reject(new Error(data.error))
        else resolve(data.value)
      }
      engine.addEventListener('message', hear)
      engine.postMessage({id, request: {kind: 'call', method, params}})
    }),
    /** How long the same work takes, to see how much the processor is slowed down. */
    work: () => {
      const once = () => {
        const from = now()
        let last = 1
        // Each step needs the one before, or a browser may find a shortcut, and only sometimes.
        for (let i = 0; i < 3e7; i++) last = (Math.imul(last, 1103515245) + 12345) | 0
        window.workDone = last // or it could leave all of it out
        return now() - from
      }
      once() // the first time, the browser hasn't compiled it yet
      return Array.from({length: 5}, once).toSorted((a, b) => a - b)[2]
    },
    click: href => {
      delete marks.messages
      seen.delete('messages')
      left = scroller()
      const row = document.querySelector(`.rooms a[href="${CSS.escape(href)}"]`) ?? [...document.querySelectorAll('.rooms a')].find(each => each.getAttribute('href') === href)
      marks.clicked = now()
      row.click()
    },
    /** Scrolls up as a thumb does, and back down at the start. */
    scroll: async forMs => {
      const element = scroller()
      const frames = []
      let [last, step, moved] = [await frame(), -40, 0]
      for (const end = last + forMs; last < end;) {
        element.scrollTop += step
        if (element.scrollTop <= 0) step = 40
        moved += Math.abs(step)
        const at = await frame()
        frames.push(at - last)
        last = at
      }
      return {frames, moved}
    },
    /** By scrolling, which loads all in between. */
    toMessage: async id => {
      while (!document.querySelector(`[data-event="${id}"]`)) {
        scroller().scrollTop = 0
        await new Promise(resolve => setTimeout(resolve, 20))
      }
    },
    toStart: async () => {
      while (!/^Start/.test(document.querySelector('.conversation .edge').textContent)) {
        scroller().scrollTop = 0
        await new Promise(resolve => setTimeout(resolve, 20))
      }
    },
  }
}

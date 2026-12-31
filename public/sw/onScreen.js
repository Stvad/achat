// Shows notifications and takes them down so that none stays behind without its data, on which a tap does nothing. Why Chrome on Android makes that
// hard: docs/architecture.md, "Taking one down".
{
  const {pause, within, openWindows} = self.notes
  /** Until one has surely arrived. A guess with room to spare: nothing says when. */
  const ARRIVES_MS = 3000
  /** What's noted with one has to be said before anybody knows how long the browser takes to answer. */
  const ANSWERS_MS = 30_000
  /** Only browsers made from Chromium have it. */
  const {userAgentData} = self.navigator
  const isAndroid = userAgentData?.platform === 'Android'
  const canStayBehind = isAndroid
  /** Chromium on computers deletes what it has noted of a notification if anybody lists them, also a page, before it's on the screen. Nobody can
   *  change it any more then, or take it down, and a tap on it does nothing. */
  const canBeForgotten = !!userAgentData && !isAndroid
  const LISTS_MS = 1000
  const isForgotten = async tag => canBeForgotten && (await within(LISTS_MS, self.registration.getNotifications({tag})))?.length === 0

  /** By tag, those that this service worker has shown. It never outlives the browser, so the browser can take them down. */
  const shown = new Map()
  const hasArrived = ({arrivedBy}) => Date.now() >= arrivedBy
  const pagesOpen = async () => (await openWindows()).map(({id}) => id)
  /** For one that an earlier service worker has shown. If a page is still open that was open then, the browser hasn't been started anew since. */
  const hasArrivedInThisRun = async ({data}) => {
    const {arrivedBy, pages} = data?.shown ?? {}
    if (!hasArrived({arrivedBy}) || !Array.isArray(pages)) return false
    const open = await pagesOpen()
    return pages.some(id => open.includes(id))
  }
  /** One that's only still there because it can't be closed yet. */
  const isLeaving = ({data}) => data?.isLeaving === true
  const show = async (title, options) => {
    const {tag, data} = options
    const state = {arrivedBy: Infinity}
    shown.set(tag, state)
    try {
      const noted = canStayBehind && {data: {...data, shown: {arrivedBy: Date.now() + ANSWERS_MS + ARRIVES_MS, pages: await pagesOpen()}}}
      await self.registration.showNotification(title, {...options, ...noted})
      // Once is enough: this one takes the place of what's on the screen by now, and that's never forgotten.
      if (await isForgotten(tag)) await self.registration.showNotification(title, {...options, renotify: false, silent: true})
    } finally {
      state.arrivedBy = Date.now() + ARRIVES_MS
      const last = shown.get(tag) // one that began later may have been answered first, and this one can still take its place
      last.arrivedBy = Math.max(last.arrivedBy, state.arrivedBy) // Infinity while that one isn't answered
    }
  }
  const closeOnceArrived = async tag => {
    for (;;) {
      await pause(ARRIVES_MS + 100) // a timer can be a little early
      const last = shown.get(tag)
      const leaving = (await self.registration.getNotifications({tag})).filter(isLeaving)
      if (!leaving.length) return // it's gone, or a message has taken its place
      // Not if another one was shown while it looked: `close` would take that one down.
      if (hasArrived(last) && shown.get(tag) === last) return leaving.forEach(one => one.close())
    }
  }

  self.onScreen = {
    show,
    /** Chrome asks for no notification for a push while achat is visible (`push_messaging_notification_manager.cc`). Safari does. */
    needsNoneWhileVisible: !!userAgentData,
    /** Whether all that a notification says can be seen. Others than Android show a few lines. */
    opensUp: isAndroid,
    /** It was on the screen, and the browser can take down what was tapped. */
    wasTapped: ({tag}) => { if (!shown.has(tag)) shown.set(tag, {arrivedBy: 0}) },
    isLeaving,
    /** Whether `close` surely takes this one off the screen, too. */
    canClose: async one => {
      if (!canStayBehind) return true
      const wasThere = await hasArrivedInThisRun(one)
      const state = shown.get(one.tag) // after that, or it could be shown again meanwhile
      return state ? hasArrived(state) : wasThere
    },
    /** Resolves once it says nothing any more, to `gone`: a promise for when it's off the screen. Whether it `canClose` is asked before, because
     *  another one could take its place meanwhile. */
    takeDown: async (one, canClose) => {
      if (canClose) return one.close()
      const {tag} = one
      const state = shown.get(tag)
      if (state && isLeaving(one)) return
      // With an `arrived` of its own, as each message has: whoever wants this one gone doesn't mean the message that takes its place.
      await show('achat', {...self.pictures, tag, renotify: false, silent: true, data: {isLeaving: true, arrived: `none ${Date.now()}`}})
      return {gone: closeOnceArrived(tag)}
    },
  }
}

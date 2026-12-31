// Shows notifications and takes them down so that none stays behind without its data, on which a tap does nothing.
//
// Chrome on Android notes a notification, answers `showNotification`, and only then looks at its text and passes it on to the installed app.
// `close` deletes what was noted at once and takes a shorter way, so it can be there first. Nothing says when a notification has arrived. And
// Chrome takes only those off the screen that it has shown, or that were tapped, since it was started: of others, `close` deletes just the data.
// Read in the source of version 159: `platform_notification_service_impl.cc`, `notification_platform_bridge_android.cc` and `.h`.
{
  /** Until one has surely arrived. On a phone, one came 0.13 seconds after the `close` that had overtaken it. */
  const ARRIVES_MS = 3000
  /** Only browsers made from Chromium have it. */
  const {userAgentData} = self.navigator
  const canStayBehind = userAgentData?.platform === 'Android'

  /** By tag, those that this service worker has shown. It never outlives the browser, so the browser can take them down. */
  const shown = new Map()
  const hasArrived = ({running, arrivedBy}) => !running && Date.now() >= arrivedBy
  const show = async (title, options) => {
    const {tag} = options
    const state = shown.get(tag) ?? {last: 0, running: 0, arrivedBy: 0}
    shown.set(tag, state)
    state.last++
    state.running++
    try {
      await self.registration.showNotification(title, options)
    } finally {
      state.running--
      state.arrivedBy = Date.now() + ARRIVES_MS
    }
  }
  const pause = ms => new Promise(resolve => setTimeout(resolve, ms))
  const closeOnceArrived = async (tag, state) => {
    const mine = state.last
    while (!hasArrived(state)) await pause(Math.max(100, state.arrivedBy - Date.now()))
    for (const one of await self.registration.getNotifications({tag})) if (state.last === mine) one.close() // or a new one has taken its place
  }

  self.onScreen = {
    show,
    /** Chrome asks for no notification for a push while achat is visible (`push_messaging_notification_manager.cc`). Safari does. */
    needsNoneWhileVisible: !!userAgentData,
    /** One that's only still there because it can't be closed yet. It says nothing. It has an `arrived` of its own, as each message does: whoever
     *  wants it gone doesn't mean the message that takes its place. */
    isLeaving: ({data}) => data?.isLeaving === true,
    /** It was on the screen, and the browser can take down what was tapped. */
    wasTapped: ({tag}) => { if (tag && !shown.has(tag)) shown.set(tag, {last: 0, running: 0, arrivedBy: 0}) },
    /** Resolves once it says nothing any more, to `gone`: a promise for when it's off the screen. */
    takeDown: async one => {
      const {tag} = one
      const state = shown.get(tag)
      if (!canStayBehind || !tag || (state && hasArrived(state))) return one.close()
      if (state && self.onScreen.isLeaving(one)) return
      await show('achat', {...self.pictures, tag, renotify: false, silent: true, data: {isLeaving: true, arrived: `none ${Date.now()}`}})
      return {gone: closeOnceArrived(tag, shown.get(tag))}
    },
  }
}

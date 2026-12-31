/**
 * What's tried, in this order. `way` is how the notification says where it leads:
 * - `hash`: with an address of which only what's after the # differs, as achat does it (`navigate`).
 * - `path`: the same with another path, so that a page would have to load.
 * - `click`: without an address. The service worker hears of the tap (`notificationclick`), focuses the page and tells it.
 * - `declarative`: with an address, shown by the system itself, without the service worker.
 * With `hasPicture`, it has a picture of its own, and the page asks whether that could be seen.
 */
const AWAY = 'Press Start. Then go to the home screen. In about 10 seconds a notification comes: tap it.'
const LOOK = ' Look at the little picture beside its text before you tap.'
const CLOSED = 'Press Start. Then close this app: open the app switcher and push it away upwards. In about 20 seconds a notification comes: tap it.'
export const STEPS = [
  {way: 'hash', state: 'background', waitsMs: 10_000, say: AWAY},
  {way: 'click', state: 'background', waitsMs: 10_000, say: AWAY + LOOK, hasPicture: true},
  {way: 'path', state: 'background', waitsMs: 10_000, say: AWAY},
  {way: 'declarative', state: 'background', waitsMs: 10_000, say: AWAY + LOOK, hasPicture: true},
  {way: 'hash', state: 'closed', waitsMs: 20_000, say: CLOSED},
  {way: 'hash', state: 'background, opened by a tap before', waitsMs: 10_000, say: AWAY},
  {way: 'click', state: 'closed', waitsMs: 20_000, say: CLOSED},
  {way: 'hash', state: 'asleep for three minutes', waitsMs: 180_000, say: 'Press Start. Then go to the home screen and lock the device. In three minutes a notification comes: tap it and unlock.'},
]
